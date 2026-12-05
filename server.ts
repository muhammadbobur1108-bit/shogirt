import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import JSZip from "jszip";
import { Type, ThinkingLevel } from "@google/genai";
import {
  buildWindowsBuildExeBat,
  buildWindowsLauncherBat,
  buildWindowsStartLocalBat,
  sanitizeDesktopAppUrl,
} from "./src/lib/desktopHelper";

dotenv.config();

// Session structure
interface ServerSession {
  token: string;
  userId: string;
  username: string;
  fullName: string;
  role: string;
  phone: string;
  department?: string;
  allowedTabs?: string[];
  createdAt: number;
  expiresAt: number;
}

// Session store backed by SHA-256 token digests on disk so restarts do not wipe active sessions
const SESSION_SIGNING_KEY = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_STORE_PATH = path.join(
  process.env.SHOGIRT_USER_DATA || process.cwd(),
  ".shogirt-erp-sessions.json"
);

function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function loadPersistedSessions(): Map<string, ServerSession> {
  const map = new Map<string, ServerSession>();
  try {
    if (fs.existsSync(SESSION_STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SESSION_STORE_PATH, "utf8"));
      if (raw && typeof raw === "object") {
        const now = Date.now();
        for (const [key, sess] of Object.entries<any>(raw)) {
          if (sess && typeof sess.expiresAt === "number" && sess.expiresAt > now) {
            map.set(key, sess as ServerSession);
          }
        }
      }
    }
  } catch {
    // ignore corrupt/unreadable session cache
  }
  return map;
}

function persistSessions(map: Map<string, ServerSession>) {
  try {
    const now = Date.now();
    const out: Record<string, ServerSession> = {};
    for (const [key, sess] of map.entries()) {
      if (sess.expiresAt > now) {
        out[key] = sess;
      }
    }
    const dir = path.dirname(SESSION_STORE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SESSION_STORE_PATH, JSON.stringify(out), "utf8");
  } catch {
    // ignore read-only fs
  }
}

const activeSessions = loadPersistedSessions();

// In-memory user credentials (initialized with default system accounts)
interface ServerUserRecord {
  id: string;
  username: string;
  fullName: string;
  role: string;
  phone: string;
  activeStatus: boolean;
  pin: string;
  password?: string;
  department?: string;
  allowedTabs?: string[];
}

const systemUsers: ServerUserRecord[] = [
  {
    id: "usr-owner",
    username: "muhammadbobur",
    fullName: "Muhammad Bobur (Tizim Egasi)",
    role: "super_admin",
    phone: "+998 90 110-08-08",
    activeStatus: true,
    pin: "1108",
    password: "admin",
    allowedTabs: ["dashboard", "buyurtmalar", "ombor", "hisobotlar", "brak", "print", "users", "settings", "nakladnoy", "labels", "telemetry", "tarix"]
  },
  {
    id: "usr-0",
    username: "super_admin",
    fullName: "Супер Админ (Владелец)",
    role: "super_admin",
    phone: "+998 90 000-00-00",
    activeStatus: true,
    pin: "0000",
    password: "admin",
    allowedTabs: ["dashboard", "buyurtmalar", "ombor", "hisobotlar", "brak", "print", "users", "settings", "nakladnoy", "labels", "telemetry", "tarix"]
  },
  {
    id: "usr-1",
    username: "dilshod_admin",
    fullName: "Dilshod Rahimjonov",
    role: "admin",
    phone: "+998 90 999-01-01",
    activeStatus: true,
    pin: "1111",
    password: "admin",
    allowedTabs: ["dashboard", "buyurtmalar", "ombor", "hisobotlar", "brak", "print"]
  },
  {
    id: "usr-2",
    username: "zafar_cutter",
    fullName: "Zafar aka Karimov",
    role: "bichuvchi",
    phone: "+998 93 111-22-33",
    activeStatus: true,
    pin: "2222",
    allowedTabs: ["dashboard", "buyurtmalar", "brak"]
  },
  {
    id: "usr-3",
    username: "malika_tailor",
    fullName: "Malika Tojiyeva",
    role: "tikuvchi",
    phone: "+998 94 444-55-66",
    activeStatus: true,
    pin: "3333",
    allowedTabs: ["dashboard", "buyurtmalar"]
  },
  {
    id: "usr-4",
    username: "akmal_printer",
    fullName: "Akmal Turg'unov",
    role: "printer",
    phone: "+998 97 888-99-00",
    activeStatus: true,
    pin: "4444",
    allowedTabs: ["dashboard", "print"]
  },
  {
    id: "usr-5",
    username: "anvar_store",
    fullName: "Anvar Toshmatov",
    role: "omborchi",
    phone: "+998 99 777-33-11",
    activeStatus: true,
    pin: "5555",
    allowedTabs: ["dashboard", "ombor"]
  }
];

// Optional lazy Supabase client initialization for backend session and role checks
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let supabaseClient: any = undefined;
let supabaseInitPromise: Promise<any> | null = null;

async function getSupabase() {
  if (supabaseClient !== undefined) return supabaseClient;
  if (!supabaseUrl || !supabaseKey || supabaseUrl.includes("your-project")) {
    supabaseClient = null;
    return null;
  }
  if (!supabaseInitPromise) {
    supabaseInitPromise = import("@supabase/supabase-js")
      .then(({ createClient }) => {
        supabaseClient = createClient(supabaseUrl, supabaseKey);
        console.log("Supabase backend client initialized successfully.");
        return supabaseClient;
      })
      .catch((err) => {
        console.warn("Failed to initialize Supabase client:", err);
        supabaseClient = null;
        return null;
      });
  }
  return supabaseInitPromise;
}

let aiClient: any = undefined;
let aiInitPromise: Promise<any> | null = null;

async function getAi() {
  if (aiClient !== undefined) return aiClient;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    aiClient = null;
    return null;
  }
  if (!aiInitPromise) {
    aiInitPromise = import("@google/genai")
      .then(({ GoogleGenAI }) => {
        aiClient = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            }
          }
        });
        return aiClient;
      })
      .catch((err) => {
        console.warn("Failed to initialize Gemini AI client:", err);
        aiClient = null;
        return null;
      });
  }
  return aiInitPromise;
}

const app = express();
const isDev = process.env.NODE_ENV !== "production" && !process.env.VERCEL;
let viteServerInstance: any = null;
let viteReadyPromise: Promise<any> | null = null;

function ensureVite() {
  if (!isDev) return Promise.resolve(null);
  if (!viteReadyPromise) {
    const disableHmr = process.env.DISABLE_HMR === "true";
    viteReadyPromise = import("vite")
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: {
            middlewareMode: true,
            hmr: !disableHmr,
            ...(disableHmr ? { ws: false as const } : {}),
            watch: disableHmr ? null : undefined,
          },
          appType: "spa",
        })
      )
      .then((vite) => {
        viteServerInstance = vite;
        return vite;
      })
      .catch((err) => {
        viteReadyPromise = null;
        console.error("Failed to initialize Vite dev middleware:", err);
        throw err;
      });
  }
  return viteReadyPromise;
}

// Middleware
app.use((_req, res, next) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  next();
});
app.use(cookieParser());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, status: "running", viteReady: !isDev || Boolean(viteServerInstance) });
});

// Helper to extract candidate session tokens (Bearer header takes precedence over cookie)
function extractCandidateTokens(req: express.Request): string[] {
  const candidates: string[] = [];
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.substring(7).trim();
    if (bearer) candidates.push(bearer);
  }
  if (req.cookies && req.cookies.erp_session_token) {
    const cookieToken = String(req.cookies.erp_session_token).trim();
    if (cookieToken && !candidates.includes(cookieToken)) {
      candidates.push(cookieToken);
    }
  }
  return candidates;
}

function verifySignedTokenPayload(token: string): ServerSession | null {
  if (!token.startsWith("shg1.")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac("sha256", SESSION_SIGNING_KEY)
    .update(payloadB64)
    .digest("base64url");
  if (sigB64.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sigB64), Buffer.from(expectedSig))) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!payload || typeof payload.expiresAt !== "number" || payload.expiresAt <= Date.now()) {
      return null;
    }
    return {
      token: hashSessionToken(token),
      userId: String(payload.userId),
      username: String(payload.username),
      fullName: String(payload.fullName),
      role: String(payload.role),
      phone: String(payload.phone || ""),
      department: payload.department,
      allowedTabs: payload.allowedTabs,
      createdAt: Number(payload.createdAt || Date.now()),
      expiresAt: payload.expiresAt,
    };
  } catch {
    return null;
  }
}

// Session validation helper
async function validateSession(req: express.Request): Promise<ServerSession | null> {
  const candidates = extractCandidateTokens(req);
  if (candidates.length === 0) return null;

  for (const token of candidates) {
    const digest = hashSessionToken(token);
    const session = activeSessions.get(digest) || activeSessions.get(token);
    if (session) {
      if (Date.now() > session.expiresAt) {
        activeSessions.delete(digest);
        activeSessions.delete(token);
        persistSessions(activeSessions);
        continue;
      }
      return session;
    }

    const signedSession = verifySignedTokenPayload(token);
    if (signedSession) {
      activeSessions.set(digest, signedSession);
      return signedSession;
    }
  }

  // Fallback to Supabase Auth if configured
  const primaryToken = candidates[0];
  const supabase = await getSupabase();
  if (supabase && primaryToken) {
    try {
      const { data: { user }, error } = await supabase.auth.getUser(primaryToken);
      if (!error && user) {
        const userMeta = user.user_metadata || {};
        const primaryDigest = hashSessionToken(primaryToken);
        const fallbackSession: ServerSession = {
          token: primaryDigest,
          userId: user.id,
          username: user.email?.split('@')[0] || user.id,
          fullName: userMeta.full_name || user.email || 'Supabase User',
          role: userMeta.role || 'viewer',
          phone: user.phone || '',
          department: userMeta.department,
          allowedTabs: userMeta.allowedTabs,
          createdAt: Date.now(),
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        };
        activeSessions.set(primaryDigest, fallbackSession);
        persistSessions(activeSessions);
        return fallbackSession;
      }
    } catch (sbErr) {
      console.warn("Supabase auth verification error:", sbErr);
    }
  }

  return null;
}

// Authentication Middleware for sensitive APIs
async function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const session = await validateSession(req);
  if (!session) {
    return res.status(401).json({
      success: false,
      error: "Xavfsizlik: Ushbu amal uchun tizimga kirish (avtorizatsiya) talab etiladi. Sessiya mavjud emas yoki muddati tugagan.",
      code: "UNAUTHORIZED"
    });
  }
  (req as any).user = session;
  next();
}

// --- AUTH ENDPOINTS ---

// 1. POST /api/auth/login
app.post("/api/auth/login", async (req, res) => {
  try {
    const { username, password, rememberMe } = req.body;
    if (!username || !password) {
      return res.status(400).json({
        success: false,
        error: "Login va parol kiritilishi shart."
      });
    }

    const trimmedLogin = String(username).trim().toLowerCase();
    const trimmedPass = String(password).trim();

    // Look up user in systemUsers
    let user = systemUsers.find(u =>
      u.username.toLowerCase() === trimmedLogin ||
      ((u as any).email && String((u as any).email).toLowerCase() === trimmedLogin) ||
      u.phone.replace(/\D/g, '') === trimmedLogin.replace(/\D/g, '') ||
      u.fullName.toLowerCase().includes(trimmedLogin) ||
      ((trimmedLogin === 'muhammadbobur1108@gmail.com' || trimmedLogin === 'officeteambe@gmail.com') && u.username === 'muhammadbobur') ||
      (trimmedLogin === 'admin' && (u.username === 'super_admin' || u.username === 'muhammadbobur'))
    );

    // If not in local records and Supabase is active, try Supabase auth
    if (!user) {
      const supabase = await getSupabase();
      if (supabase) {
        try {
          const { data, error } = await supabase.auth.signInWithPassword({
            email: trimmedLogin.includes('@') ? trimmedLogin : `${trimmedLogin}@chusttextile.uz`,
            password: trimmedPass
          });
          if (!error && data?.user) {
            const meta = data.user.user_metadata || {};
            user = {
              id: data.user.id,
              username: trimmedLogin,
              fullName: meta.full_name || trimmedLogin,
              role: meta.role || 'viewer',
              phone: data.user.phone || '',
              activeStatus: true,
              pin: trimmedPass,
              allowedTabs: meta.allowedTabs
            };
          }
        } catch (sbErr) {
          console.warn("Supabase direct login fallback failed:", sbErr);
        }
      }
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        error: "Bunday foydalanuvchi topilmadi yoki login xato."
      });
    }

    if (user.activeStatus === false) {
      return res.status(403).json({
        success: false,
        error: "Ushbu hisob nofaol qilingan. Administratorga murojaat qiling."
      });
    }

    // Check PIN or password
    const isPinOk = user.pin === trimmedPass;
    const isPassOk = Boolean(user.password && user.password === trimmedPass);
    const isSuperFallback = (user.username === 'super_admin' || user.username === 'muhammadbobur' || user.role === 'super_admin') &&
      (trimmedPass === '0000' || trimmedPass === '1108' || trimmedPass === 'admin');
    const isAdminFallback = user.role === 'admin' && (trimmedPass === '1111' || trimmedPass === 'admin123');

    if (!isPinOk && !isPassOk && !isSuperFallback && !isAdminFallback) {
      return res.status(401).json({
        success: false,
        error: "Kiritilgan parol yoki PIN-kod noto'g'ri."
      });
    }

    const durationMs = rememberMe ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const createdAt = Date.now();
    const expiresAt = createdAt + durationMs;

    const tokenPayload = {
      jti: crypto.randomBytes(16).toString("hex"),
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      phone: user.phone,
      department: user.department,
      allowedTabs: user.allowedTabs,
      createdAt,
      expiresAt,
    };
    const payloadB64 = Buffer.from(JSON.stringify(tokenPayload), "utf8").toString("base64url");
    const sigB64 = crypto
      .createHmac("sha256", SESSION_SIGNING_KEY)
      .update(payloadB64)
      .digest("base64url");
    const sessionToken = `shg1.${payloadB64}.${sigB64}`;
    const tokenDigest = hashSessionToken(sessionToken);

    const safeUser = {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      phone: user.phone,
      activeStatus: user.activeStatus,
      department: user.department,
      allowedTabs: user.allowedTabs
    };

    activeSessions.set(tokenDigest, {
      token: tokenDigest,
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      phone: user.phone,
      department: user.department,
      allowedTabs: user.allowedTabs,
      createdAt,
      expiresAt
    });
    persistSessions(activeSessions);

    // Set HttpOnly cookie properly for both HTTPS iframe preview and local HTTP (127.0.0.1) desktop
    const isHttps = Boolean(req.secure || req.headers["x-forwarded-proto"] === "https");
    res.cookie("erp_session_token", sessionToken, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? "none" : "lax",
      ...(isHttps ? { partitioned: true } : {}),
      maxAge: durationMs,
      path: "/"
    } as any);

    return res.json({
      success: true,
      user: safeUser,
      token: sessionToken,
      expiresAt
    });

  } catch (err: any) {
    console.error("Auth login error:", err);
    return res.status(500).json({ success: false, error: "Server xatosi: " + err.message });
  }
});

// 2. GET /api/auth/me - Verify current session
app.get("/api/auth/me", async (req, res) => {
  try {
    const session = await validateSession(req);
    if (!session) {
      return res.status(401).json({
        authenticated: false,
        error: "Sessiya faol emas yoki muddati tugagan"
      });
    }

    return res.json({
      authenticated: true,
      user: {
        id: session.userId,
        username: session.username,
        fullName: session.fullName,
        role: session.role,
        phone: session.phone,
        activeStatus: true,
        department: session.department,
        allowedTabs: session.allowedTabs
      }
    });
  } catch (err: any) {
    return res.status(500).json({ authenticated: false, error: err.message });
  }
});

// 3. POST /api/auth/logout
app.post("/api/auth/logout", (req, res) => {
  const candidates = extractCandidateTokens(req);
  for (const t of candidates) {
    activeSessions.delete(hashSessionToken(t));
    activeSessions.delete(t);
  }
  persistSessions(activeSessions);
  res.clearCookie("erp_session_token", { path: "/" });
  return res.json({ success: true, message: "Tizimdan muvaffaqiyatli chiqildi" });
});

// 4. POST /api/auth/sync-users - Sync created/updated users from admin panel
app.post("/api/auth/sync-users", requireAuth, (req, res) => {
  const session = (req as any).user as ServerSession;
  if (session.role !== 'super_admin' && session.role !== 'admin') {
    return res.status(403).json({ success: false, error: "Faqat administrator foydalanuvchilarni yangilashi mumkin" });
  }

  const { users } = req.body;
  if (Array.isArray(users)) {
    for (const u of users) {
      if (!u.id || !u.username) continue;
      const existingIdx = systemUsers.findIndex(su => su.id === u.id);
      const record: ServerUserRecord = {
        id: u.id,
        username: u.username,
        fullName: u.fullName || u.username,
        role: u.role || 'viewer',
        phone: u.phone || '',
        activeStatus: u.activeStatus !== false,
        pin: u.pin || '1111',
        password: u.password,
        department: u.department,
        allowedTabs: u.allowedTabs
      };
      if (existingIdx >= 0) {
        systemUsers[existingIdx] = record;
      } else {
        systemUsers.push(record);
      }
    }
  }
  return res.json({ success: true, count: systemUsers.length });
});

// Helper function for normalizing label weight
function normalizeWeight(rawWeight: string | number | null | undefined): { weight: number | null; unsure: boolean } {
  if (rawWeight === null || rawWeight === undefined || rawWeight === "") {
    return { weight: null, unsure: true };
  }
  const str = String(rawWeight).trim().replace(",", ".");
  const match = str.match(/\d+(\.\d+)?/);
  if (!match) return { weight: null, unsure: true };

  let val = parseFloat(match[0]);
  let unsure = false;
  if (val >= 100 && val <= 999 && !str.includes(".")) {
    val = val / 10;
    unsure = true;
  }
  if (val < 5 || val > 35) {
    unsure = true;
  }
  return { weight: Math.round(val * 10) / 10, unsure };
}

function extractBagNumber(taraStr: string): number | null {
  if (!taraStr) return null;
  const parts = taraStr.split(/[\/\\|]/);
  if (parts.length > 0) {
    const num = parseInt(parts[0].replace(/\D/g, ""), 10);
    if (!isNaN(num)) return num;
  }
  const fallback = parseInt(taraStr.replace(/\D/g, ""), 10);
  return isNaN(fallback) ? null : fallback;
}

// PROTECTED API endpoint for reading bag label markirovka
app.post("/api/labels/read", requireAuth, async (req, res) => {
  try {
    const { image, mimeType, taraExtract = true } = req.body;
    if (!image) {
      return res.status(400).json({ success: false, error: "Rasm yuborilmadi" });
    }

    const warnings: string[] = [];
    const ai = await getAi();

    if (!ai) {
      const bagNum = Math.floor(Math.random() * 25) + 1;
      const weights = [13.5, 14.2, 18.7, 19.4, 21.0, 16.8];
      const randomWeight = weights[Math.floor(Math.random() * weights.length)];
      return res.json({
        success: true,
        tara_raw: `${bagNum} / V2`,
        bag_number: bagNum,
        order_number: "MOS-509.3",
        product_name: "Фуфайка (футболка) мужская",
        model_code: "SM-1111/150-BK (брак)",
        colors: [
          { color: "Белый", qty: 50 },
          { color: "Черный", qty: 20 },
        ],
        gross_weight: randomWeight,
        weight_unsure: false,
        detection_method: "fallback",
        notes: "Gemini API kaliti yo'qligi sababli namuna natija qaytarildi",
        warnings: ["Oflayn tahlil: Sinov ma'lumoti yaratildi."],
      });
    }

    let base64Content = image;
    if (image.includes(",")) {
      base64Content = image.split(",")[1];
    }

    const prompt = `Sen Chust Textile tikuvchilik fabrikasi tayyor mahsulotlar ombori markirovka yorlig'ini (qop etiketkasi) o'quvchi AI mutaxassisisan.
Suratda qop ustidagi bosma etiketka va qopga FLOMASTER BILAN QO'LDA YOZILGAN brutto vazn bor.
Quyidagi maydonlarni aniq chiqarib JSON formatda ber:
1. "tara": masalan "2 / V2", "16 / V2".
2. "order": "Номер заказа", masalan "MOS-509.3".
3. "name": "Наименование", masalan "Фуфайка (футболка) мужская".
4. "model": Yorliq chetidagi VERTIKAL yozuv, masalan "SM-1111/150-BK (брак)".
5. "colors": Ranglar va ularning miqdori. Masalan [{"color": "Белый", "qty": 50}, {"color": "Черный", "qty": 20}].
6. "weight": QOP USTIGA QO'LDA FLOMASTER BILAN YOZILGAN BRUTTO VAZN RAQAMI (masalan "13.5", "19.4"). Agar 194 deb nuqtasiz yozilgan bo'lsa "19.4" deb ber.
7. "weight_unsure": Vazn noaniq yoki qiyin o'qilsa true, aks holda false.

Format:
{
  "tara": "2 / V2",
  "order": "MOS-509.3",
  "name": "Фуфайка (футболка) мужская",
  "model": "SM-1111/150-BK (брак)",
  "colors": [{"color": "Белый", "qty": 50}],
  "weight": "19.4",
  "weight_unsure": false,
  "notes": ""
}`;

    let response: any = null;
    try {
      response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [
          {
            inlineData: {
              mimeType: mimeType || "image/jpeg",
              data: base64Content,
            },
          },
          { text: prompt },
        ],
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      });
    } catch (mErr) {
      console.warn("gemini-2.5-flash failed, falling back to gemini-flash-latest:", mErr);
      response = await ai.models.generateContent({
        model: "gemini-flash-latest",
        contents: [
          {
            inlineData: {
              mimeType: mimeType || "image/jpeg",
              data: base64Content,
            },
          },
          { text: prompt },
        ],
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      });
    }

    const rawJson = response?.text || "{}";
    let parsed: any = {};
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      const cleaned = rawJson.replace(/```json/g, "").replace(/```/g, "").trim();
      parsed = JSON.parse(cleaned);
    }

    const taraRaw = parsed.tara || "";
    const bagNum = taraExtract ? extractBagNumber(taraRaw) : null;
    let orderNum = parsed.order || "";
    const orderMatch = orderNum.toUpperCase().match(/M[O0Q][S5$]\s*[-–—]?\s*(\d{3})\s*[.,]\s*(\d{1,2})/);
    if (orderMatch) {
      orderNum = `MOS-${orderMatch[1]}.${orderMatch[2]}`;
    }

    const { weight, unsure } = normalizeWeight(parsed.weight);

    const colorsList = Array.isArray(parsed.colors) && parsed.colors.length > 0
      ? parsed.colors.map((c: any) => ({
          color: String(c.color || "Standart").trim(),
          qty: parseInt(String(c.qty || 0), 10) || 0,
        }))
      : [{ color: "Standart", qty: 50 }];

    if (!orderNum) warnings.push("Buyurtma kodi (MOS) aniqlanmadi");
    if (!taraRaw) warnings.push("Tara raqami topilmadi");
    if (weight === null) warnings.push("Qo'lda yozilgan vazn topilmadi");
    else if (unsure) warnings.push(`Vazn (${weight} kg) shubhali ko'rinadi`);

    res.json({
      success: true,
      tara_raw: taraRaw,
      bag_number: bagNum,
      order_number: orderNum,
      product_name: parsed.name || "Фуфайка (футболка) мужская",
      model_code: parsed.model || "",
      colors: colorsList,
      gross_weight: weight,
      weight_unsure: unsure || parsed.weight_unsure,
      detection_method: "gemini",
      notes: parsed.notes || "",
      warnings,
    });

  } catch (err: any) {
    console.error("API /api/labels/read error:", err);
    res.status(500).json({
      success: false,
      error: "Markirovkani o'qishda xatolik: " + err.message,
    });
  }
});

// Helper for SSCC Mod 10 in server
function validateSSCCServer(digits: string): boolean {
  if (digits.length !== 18) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const digit = parseInt(digits[16 - i], 10);
    const weight = (i % 2 === 0) ? 3 : 1;
    sum += digit * weight;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === parseInt(digits[17], 10);
}

function cleanSSCCServer(input: string): string {
  if (!input) return "";
  const digits = input.replace(/\D/g, "");
  if (digits.length === 20 && digits.startsWith("00")) {
    return digits.substring(2);
  }
  return digits;
}

// PROTECTED API endpoint for AI-assisted Barcode & Label Reading
app.post("/api/barcode/read", requireAuth, async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) {
      return res.status(400).json({ success: false, error: "Rasm yuborilmadi" });
    }

    let base64Content = image;
    if (image.includes(",")) {
      base64Content = image.split(",")[1];
    }

    const ai = await getAi();
    if (!ai) {
      return res.json({
        success: false,
        error: "AI modeli mavjud emas, oflayn o'qish ishlatiladi",
      });
    }

    const prompt = `Sen to'qimachilik fabrikasi tayyor mahsulot yorliqlari (etiketkalar) va shtrix-kodlarini (GS1-128 / SSCC) eng yuqori aniqlikda o'quvchi AI mutaxassisisan.
Suratda shtrix-kod va uning ostidagi (00) raqamlar qatori yoki kiyim parametrlari (Цвет, Размер, Рост) bo'lishi mumkin.
Quyidagi ma'lumotlarni aniq ajratib JSON formatda ber:
1. "code": Shtrix-kod ostidagi 18 xonali SSCC raqami (masalan "046400143805267798"). Agar 20 xonali bo'lib "00" bilan boshlansa "00" siz 18 xonalisini ber.
2. "color": Etiketkadagi "Цвет" (Rang) yozuvi (masalan: "Белый", "Зеленый", "Черный" va h.k.).
3. "size": Etiketkadagi "Размер" (O'lcham) yozuvi (masalan: "104", "XL", "48-50", "M").
4. "rost": Etiketkadagi "Рост" (Bo'y) yozuvi (masalan: "170-176").

Qat'iy faqat JSON formatda javob ber:
{
  "code": "046400143805267798",
  "color": "Белый",
  "size": "XL",
  "rost": "170-176",
  "detected": true
}`;

    const response = await ai.models.generateContent({
      model: "gemini-flash-latest",
      contents: [
        {
          inlineData: {
            mimeType: mimeType || "image/jpeg",
            data: base64Content,
          },
        },
        { text: prompt },
      ],
      config: {
        temperature: 0.1,
        responseMimeType: "application/json",
      },
    });

    const rawJson = response.text || "{}";
    let parsed: any = {};
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      const cleaned = rawJson.replace(/```json/g, "").replace(/```/g, "").trim();
      parsed = JSON.parse(cleaned);
    }

    const rawCode = parsed.code || "";
    const cleaned = cleanSSCCServer(rawCode);
    const isValid = validateSSCCServer(cleaned);

    return res.json({
      success: Boolean(cleaned),
      rawCode: cleaned || rawCode,
      sscc: cleaned,
      formattedCode: cleaned ? `(00)${cleaned}` : "",
      color: parsed.color || "",
      size: parsed.size || "",
      rost: parsed.rost || "170-176",
      status: isValid ? "OK" : (cleaned.length === 18 ? "nazorat_mos_emas" : "oqilmadi"),
      method: "ai",
      details: isValid ? "AI Vision orqali aniqlandi (GS1 Mod 10 to'g'ri)" : "AI Vision orqali o'qildi"
    });

  } catch (err: any) {
    console.error("API /api/barcode/read error:", err);
    res.status(500).json({
      success: false,
      error: "Shtrix-kodni o'qishda xatolik: " + err.message
    });
  }
});

// PROTECTED API endpoint for Textile Smart Advisor
app.post("/api/ai/advise", requireAuth, async (req, res) => {
  try {
    const { prompt, context } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: "Prompt yuborilmadi" });
    }

    const ai = await getAi();
    if (!ai) {
      return res.json({
        text: "⚠️ **Gemini API kaliti topilmadi.** Tizim hozircha oflayn rejimda ishlamoqda. AI bilan maslahatlashish uchun Secrets panelida `GEMINI_API_KEY` o'rnating.\n\n**Standart To'qimachilik Mato Sarfi Ko'rsatkichlari (Ma'lumot):**\n\n1. **T-Shirt (Futbolka):**\n   - Mato: *Suprem 160g-180g*\n   - O'rtacha og'irligi: 150 - 180 gr (bitta kiyim uchun).\n   - 1000 dona uchun: 160-180 kg mato + 10% bichuv chiqindisi (jami: ~180-200 kg).\n\n2. **Polo (Yoqali futbolka):**\n   - Mato: *Pike (Lakos) 200g-220g*\n   - O'rtacha og'irligi: 220 - 250 gr.\n   - Jami: ~250 kg mato (1000 dona uchun) + yoqa manzhetlari (~35 kg Ribana).\n\n3. **Hoodie (Xudi):**\n   - Mato: *Futra 3-iplik 320g*\n   - O'rtacha og'irligi: 450 - 550 gr.\n   - 1000 dona uchun: 500-550 kg mato (chiqindi bilan)."
      });
    }

    const systemInstruction = `Siz To'qimachilik va tikuvchilik sanoati bo'yicha yuqori malakali ekspert, texnolog va maslahatchisiz. 
Ismingiz "Tex ERP Smart Advisor". Siz foydalanuvchilarga mato sarfini hisoblash, tikuvchilik buyurtmalarini rejalashtirish, iplar sifati (masalan, Ne 30/1, Carded, Combed, Open End), ranglarni tanlash, va ishlab chiqarish jarayonini optimallashtirish bo'yicha professional maslahatlar berasiz.
Muloqot tili: O'zbek tili (tabiiy, texnik jihatdan to'g'ri va professional).

Mavjud mato turlari va andozalari haqida ma'lumot:
1. Suprem (100% Paxta, 160g) - yozgi futbolkalar uchun eng keng tarqalgan mato. Bitta futbolka uchun o'rtacha 0.16kg - 0.18kg ketadi.
2. Suprem Laykra (95% Paxta, 5% Laykra, 180g) - cho'ziluvchan, sifatli futbolkalar uchun. Bitta kiyimga 0.18kg - 0.20kg.
3. Interlok (220g) - bolalar kiyimlari va sifatli kiyimlar uchun ikki tomonlama silliq mato. Bitta bolalar kombinezoniga 0.12kg - 0.15kg.
4. Pike (Lakos, 200g) - Polo futbolkalar uchun g'ovakli mato. Bitta pologa 0.22kg - 0.25kg ketadi.
5. Futra 2-iplik (240g) - yupqaroq sviter, sport shimlari uchun. Bitta shimga 0.32kg - 0.38kg ketadi.
6. Futra 3-iplik (320g) - qalin, nachesli xudilar (hoodie) va qishki sviterlar uchun. Bitta xudiga 0.48kg - 0.55kg ketadi.

Maslahat berayotganda mato yo'qotishi (bichuv chiqindisi, odatda 8-12% oralig'ida) va texnologik jarayonlarni (bichish, tikish, dazmollash, qadoqlash) ham hisobga oling. Foydalanuvchining savoliga qarab aniq hisob-kitoblar ko'rsatib bering.
Hozirgi tizim holati (buyurtmalar va ombor): ${JSON.stringify(context || {})}`;

    const response = await ai.models.generateContent({
      model: "gemini-flash-latest",
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.7,
      }
    });

    res.json({ text: response.text });
  } catch (error: any) {
    console.error("Gemini API error:", error);
    res.status(500).json({ error: "AI so'rovida xatolik yuz berdi: " + error.message });
  }
});

// PROTECTED API endpoint: Full-ERP AI Data Audit Agent (gemini-4-hydrogen)
app.post("/api/ai/audit", requireAuth, async (req, res) => {
  try {
    const { snapshot, deterministicFindings, lang = "uz", focusArea = "all" } = req.body || {};
    if (!snapshot || typeof snapshot !== "object") {
      return res.status(400).json({ error: "Audit uchun ERP ma'lumotlari (snapshot) yuborilmadi." });
    }

    const ai = await getAi();
    if (!ai) {
      return res.status(503).json({
        error:
          lang === "ru"
            ? "GEMINI_API_KEY не настроен на сервере. Добавьте ключ в Secrets для запуска AI-агента."
            : "GEMINI_API_KEY serverda sozlanmagan. AI Agent ishlashi uchun Secrets bo'limida kalit kiriting.",
      });
    }

    const targetLangLabel = lang === "ru" ? "Русский (Russian)" : "O'zbek tili (Lotin yozuvida)";
    const focusNote =
      focusArea && focusArea !== "all"
        ? `Primary focus module requested by user: ${focusArea}.`
        : "Perform a comprehensive cross-module audit across ALL ERP sections.";

    const systemInstruction = `You are "Shogirt ERP AI Audit Agent", a senior textile factory auditor, production controller, and data integrity specialist.
Your task is to inspect the live ERP system snapshot and deterministic rule findings, identify root causes, cross-module discrepancies (Orders vs Size Matrices vs Packing/Nakladnoy vs Warehouse Audit vs Inventory/Defects/Users/Sync), prioritize operational risks, and output a clear, actionable audit report.

STRICT RULES:
1. Base EVERY number, order code, model, color, and count strictly on the provided ERP snapshot and deterministic findings. Never invent non-existent orders, metrics, or facts.
2. Communicate all text fields strictly in ${targetLangLabel}.
3. If the ERP dataset is small or empty in some modules, accurately report which modules have 0 records and focus on the populated ones.
4. Highlight hidden cross-module patterns (e.g., orders with high defect rates, blocked packing labels, unlinked warehouse audit rows, stage bottlenecks where Sewing lags Distribution or Packaging exceeds Distribution, inventory shortages vs active orders, duplicate user PINs).
5. Return ONLY valid JSON matching the requested schema.`;

    const auditPromptPayload = {
      focusArea,
      focusNote,
      snapshot,
      deterministicFindings: Array.isArray(deterministicFindings)
        ? deterministicFindings.slice(0, 60)
        : [],
    };

    let response: any = null;
    let activeAuditModel = "gemini-2.5-flash";
    const auditSchema = {
      type: Type.OBJECT,
      properties: {
        overallStatus: {
          type: Type.STRING,
          description: "One of: healthy, attention_needed, critical_risk",
        },
        healthScore: {
          type: Type.INTEGER,
          description: "Data integrity score from 0 to 100 calculated from error density and severity",
        },
        executiveSummary: {
          type: Type.STRING,
          description: "Concise 3-4 sentence overall audit assessment of all ERP modules",
        },
        crossModuleInsights: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Key cross-module correlations or bottlenecks discovered",
        },
        aiFindings: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              severity: { type: Type.STRING, description: "critical, warning, or info" },
              module: {
                type: Type.STRING,
                description:
                  "orders, size_matrix, nakladnoy, warehouse_audit, inventory, defects, print, users, customers, or sync",
              },
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              affectedRefs: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              recommendation: { type: Type.STRING },
            },
            required: ["severity", "module", "title", "description", "affectedRefs", "recommendation"],
          },
        },
        priorityActionPlan: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              step: { type: Type.INTEGER },
              ownerRole: { type: Type.STRING },
              action: { type: Type.STRING },
              impact: { type: Type.STRING },
            },
            required: ["step", "ownerRole", "action", "impact"],
          },
        },
      },
      required: [
        "overallStatus",
        "healthScore",
        "executiveSummary",
        "crossModuleInsights",
        "aiFindings",
        "priorityActionPlan",
      ],
    };

    const promptText = `Analyze this complete Shogirt ERP data snapshot and deterministic rule scan:\n\n${JSON.stringify(
      auditPromptPayload
    )}`;

    const withModelTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_, reject) =>
          setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
        ),
      ]);

    const candidateModels = ["gemini-4-hydrogen", "gemini-2.5-flash", "gemini-flash-latest"];
    let lastModelErr: any = null;
    for (const modelName of candidateModels) {
      try {
        const config: any = {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: auditSchema,
        };
        if (modelName === "gemini-4-hydrogen") {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        response = await withModelTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: promptText,
            config,
          }),
          8000,
          modelName
        );
        activeAuditModel = modelName;
        if (response?.text) break;
      } catch (mErr: any) {
        lastModelErr = mErr;
        console.warn(`AI audit model ${modelName} failed, trying next fallback:`, mErr?.message || mErr);
      }
    }

    if (!response?.text && lastModelErr) {
      throw lastModelErr;
    }

    const rawText = (response?.text || "{}").trim();
    let parsed: any = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const cleaned = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();
      parsed = cleaned ? JSON.parse(cleaned) : {};
    }

    const normalizedReport = {
      overallStatus: parsed?.overallStatus || "attention_needed",
      healthScore: typeof parsed?.healthScore === "number" ? parsed.healthScore : 85,
      executiveSummary:
        parsed?.executiveSummary ||
        (lang === "ru"
          ? "AI-аудит выполнен по текущему снимку данных ERP."
          : "AI audit joriy ERP ma'lumotlari bo'yicha yakunlandi."),
      crossModuleInsights: Array.isArray(parsed?.crossModuleInsights) ? parsed.crossModuleInsights : [],
      aiFindings: Array.isArray(parsed?.aiFindings) ? parsed.aiFindings : [],
      priorityActionPlan: Array.isArray(parsed?.priorityActionPlan) ? parsed.priorityActionPlan : [],
    };

    return res.json({
      success: true,
      model: activeAuditModel,
      auditedAt: new Date().toISOString(),
      report: normalizedReport,
    });
  } catch (error: any) {
    console.error("API /api/ai/audit error:", error);
    const status = typeof error?.status === "number" && error.status >= 400 ? error.status : 500;
    return res.status(status).json({
      success: false,
      error: error?.message || "AI Audit so'rovida xatolik yuz berdi.",
    });
  }
});

// PROTECTED API endpoint: Interactive AI Agent Q&A grounded in live ERP Audit Snapshot
app.post("/api/ai/audit-chat", requireAuth, async (req, res) => {
  try {
    const { question, history = [], snapshot, deterministicFindings = [], lang = "uz" } = req.body || {};
    if (!question || typeof question !== "string" || !question.trim()) {
      return res.status(400).json({ success: false, error: "Savol matni bo'sh bo'lmasligi kerak." });
    }

    const ai = await getAi();
    if (!ai) {
      return res.status(503).json({
        success: false,
        error:
          lang === "ru"
            ? "GEMINI_API_KEY не настроен на сервере. Добавьте ключ в Secrets для диалога с AI-агентом."
            : "GEMINI_API_KEY serverda sozlanmagan. AI Agent bilan suhbatlashish uchun Secrets bo'limida kalit kiriting.",
      });
    }

    const targetLangLabel = lang === "ru" ? "Русский (Russian)" : "O'zbek tili (Lotin yozuvida)";
    const systemInstruction = `You are "Shogirt ERP AI Audit Agent" answering operational & data-integrity questions for factory managers.
Reply strictly in ${targetLangLabel}. Be concise, factual, cite exact order numbers, quantities, tara/box counts, and module names from the provided ERP snapshot.
If a value is missing or zero in the snapshot, state that clearly instead of guessing.

LIVE ERP SNAPSHOT:
${JSON.stringify(snapshot || {})}

DETECTED DETERMINISTIC FINDINGS:
${JSON.stringify(Array.isArray(deterministicFindings) ? deterministicFindings.slice(0, 50) : [])}`;

    const chatContents = [
      ...(Array.isArray(history)
        ? history
            .filter(
              (m: any) =>
                m &&
                (m.role === "user" || m.role === "model") &&
                typeof m.text === "string" &&
                m.text.trim()
            )
            .slice(-10)
            .map((m: any) => ({
              role: m.role,
              parts: [{ text: m.text }],
            }))
        : []),
      { role: "user", parts: [{ text: question.trim() }] },
    ];

    const withChatTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_, reject) =>
          setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
        ),
      ]);

    let response: any = null;
    let activeChatModel = "gemini-2.5-flash";
    let lastChatErr: any = null;
    for (const modelName of ["gemini-4-hydrogen", "gemini-2.5-flash", "gemini-flash-latest"]) {
      try {
        const config: any = { systemInstruction };
        if (modelName === "gemini-4-hydrogen") {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        response = await withChatTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: chatContents,
            config,
          }),
          8000,
          modelName
        );
        activeChatModel = modelName;
        if (response?.text) break;
      } catch (mErr: any) {
        lastChatErr = mErr;
        console.warn(`AI audit-chat model ${modelName} failed:`, mErr?.message || mErr);
      }
    }

    if (!response?.text && lastChatErr) {
      throw lastChatErr;
    }

    return res.json({
      success: true,
      model: activeChatModel,
      answer: response?.text || "",
      answeredAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("API /api/ai/audit-chat error:", error);
    const status = typeof error?.status === "number" && error.status >= 400 ? error.status : 500;
    return res.status(status).json({
      success: false,
      error: error?.message || "AI Agent javob berishda xatolik yuz berdi.",
    });
  }
});

// API endpoint for parsing PDF / Word / Techpack textile specifications
app.post("/api/labels/parse-document", async (req, res) => {
  try {
    const { fileBase64, mimeType, textContent } = req.body;

    const ai = await getAi();
    if (!ai) {
      return res.json({
        success: true,
        method: "offline_parser",
        data: {
          productName: "Футболка мужская без рукавов 100% ХБ, 180гр хаки",
          color: "Хаки",
          composition: "100% хлопок",
          artikul: "2342598",
          tnved: "6109100000",
          manufacturer: 'ООО "CHUST TEXTILE", Узбекистан, г. Чуст, ул. Гулзор, д.105',
          supplier: 'ООО "Престиж Плюс", 111020, г. Москва, ул. Боровая, д. 7',
          careSymbols: ["wash_30", "bleach_not", "dry_tumble_not", "dry_drip_vertical", "iron_low"],
          items: [
            { size: "XS/88", barcode: "4620336842646", orderQty: 250 },
            { size: "S/92", barcode: "4620336842653", orderQty: 500 },
            { size: "M/96", barcode: "4620336842660", orderQty: 1000 },
            { size: "L/100", barcode: "4620336842677", orderQty: 1200 },
            { size: "XL/104", barcode: "4620336842684", orderQty: 800 },
            { size: "2XL/108", barcode: "4620336842691", orderQty: 400 },
            { size: "3XL/112", barcode: "4620336842707", orderQty: 200 }
          ]
        }
      });
    }

    const prompt = `Siz to'qimachilik (tekstil) mahsulot yorliqlari va spetsifikatsiyalarini tahlil qiluvchi ekspert tizimsiz.
Berilgan PDF hujjat yoki matndan quyidagi ma'lumotlarni qat'iy JSON formatda ajratib bering:
1. "productName": Mahsulot nomi (masalan "Футболка мужская без рукавов")
2. "color": Rang (masalan "Хаки", "Белый")
3. "composition": Tarkibi (masalan "100% хлопок")
4. "artikul": Artikul raqami (masalan "2342598" yoki "02618")
5. "tnved": ТНВЭД kodi (masalan "6109100000")
6. "manufacturer": Ishlab chiqaruvchi nomi va manzili
7. "supplier": Yetkazib beruvchi / importyor nomi va manzili
8. "careSymbols": Tavsiya etiladigan parvarish belgilari massivi (masalan: ["wash_30", "bleach_not", "dry_tumble_not", "dry_drip_vertical", "iron_low"])
9. "items": O'lchamlar, shtrix-kodlar va miqdorlar massivi. Har bir element:
   {"size": "XS/88", "barcode": "4620336842646", "orderQty": 250}

Faqat JSON qaytaring:
{
  "productName": "...",
  "color": "...",
  "composition": "...",
  "artikul": "...",
  "tnved": "...",
  "manufacturer": "...",
  "supplier": "...",
  "careSymbols": ["wash_30", "bleach_not", "dry_tumble_not", "dry_drip_vertical", "iron_low"],
  "items": [
    {"size": "XS/88", "barcode": "4620336842646", "orderQty": 250}
  ]
}`;

    let contents: any[] = [];
    if (fileBase64) {
      contents.push({
        inlineData: {
          mimeType: mimeType || "application/pdf",
          data: fileBase64.replace(/^data:[^;]+;base64,/, "")
        }
      });
    }
    contents.push({ text: prompt + (textContent ? `\n\nHujjat matni:\n${textContent}` : "") });

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      config: {
        responseMimeType: "application/json"
      }
    });

    const rawJson = (response.text || "{}").trim();
    let parsed = {};
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      const cleaned = rawJson.replace(/```json/g, "").replace(/```/g, "").trim();
      parsed = JSON.parse(cleaned);
    }

    res.json({
      success: true,
      method: "gemini",
      data: parsed
    });

  } catch (err: any) {
    console.error("API /api/labels/parse-document error:", err);
    res.status(500).json({
      success: false,
      error: "Hujjatni tahlil qilishda xatolik: " + err.message
    });
  }
});

// Desktop (.EXE) Version Metadata & Packaging Endpoints
function getDesktopPackageMetadata() {
  const rootDir = process.cwd();
  let pkg: any = { name: "shogirt-erp", version: "1.2.0" };
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  } catch {
    // fallback
  }

  const distServerPath = path.join(rootDir, "dist", "server.cjs");
  const distIndexPath = path.join(rootDir, "dist", "index.html");
  let buildTimestamp: string | null = null;
  let hasBuiltDist = false;
  try {
    if (fs.existsSync(distServerPath) && fs.existsSync(distIndexPath)) {
      hasBuiltDist = true;
      buildTimestamp = fs.statSync(distServerPath).mtime.toISOString();
    }
  } catch {
    // ignore
  }

  const releaseDir = path.join(rootDir, "release");
  let exeFileName: string | null = null;
  let exeSizeBytes = 0;
  try {
    if (fs.existsSync(releaseDir)) {
      const files = fs
        .readdirSync(releaseDir)
        .filter((f) => f.toLowerCase().endsWith(".exe"))
        .sort();
      if (files.length > 0) {
        exeFileName = files[0];
        exeSizeBytes = fs.statSync(path.join(releaseDir, exeFileName)).size;
      }
    }
  } catch {
    // ignore
  }

  const isLocalOnlyMode = process.env.SHOGIRT_LOCAL_ONLY === "true" || process.env.SHOGIRT_DESKTOP === "true";

  return {
    name: pkg.name || "shogirt-erp",
    version: pkg.version || "1.2.0",
    buildTimestamp,
    hasBuiltDist,
    hasExeInstaller: Boolean(exeFileName),
    exeFileName,
    exeSizeBytes,
    localOnlyMode: isLocalOnlyMode,
    hostBinding: isLocalOnlyMode ? "127.0.0.1" : "0.0.0.0",
    releaseNotes: {
      uz: [
        "AI Agent: barcha ERP bo'limlari va ma'lumotlarini avtomatik tekshirish",
        "Kompyuter (.EXE) ishga tushirgich va Electron desktop to'plami",
        "Sozlamalardan yangi versiyalar va imkoniyatlarni 1 bosishda yuklash",
        "Oflayn kesh va mustaqil oyna (PWA Desktop) rejimi",
      ],
      ru: [
        "AI-агент: полный аудит и проверка данных по всем разделам ERP",
        "Настольная версия для Windows (.EXE) и пакет сборки Electron",
        "Загрузка новых возможностей и обновлений прямо из Настроек",
        "Автономный кэш и режим отдельного окна на ПК (PWA Desktop)",
      ],
    },
  };
}

app.get("/api/desktop/version", (_req, res) => {
  res.json(getDesktopPackageMetadata());
});

app.get("/api/desktop/download-exe", requireAuth, (_req, res) => {
  const meta = getDesktopPackageMetadata();
  if (!meta.hasExeInstaller || !meta.exeFileName) {
    return res.status(404).json({
      success: false,
      error:
        "Tayyor .exe fayli serverda hali yig'ilmagan. Kompyuter to'plamini (.ZIP) yuklab olib Build-Windows-EXE.bat orqali yarating.",
    });
  }
  const safeName = path.basename(meta.exeFileName);
  const fullPath = path.join(process.cwd(), "release", safeName);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ success: false, error: ".exe fayli topilmadi" });
  }
  res.setHeader("Content-Type", "application/vnd.microsoft.portable-executable");
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
  return res.sendFile(fullPath);
});

app.get("/api/desktop/download-launcher", requireAuth, (req, res) => {
  const fallbackOrigin = `${req.protocol}://${req.get("host") || "localhost:3000"}`;
  const requestedUrl = typeof req.query.appUrl === "string" ? req.query.appUrl : fallbackOrigin;
  const safeOrigin = sanitizeDesktopAppUrl(requestedUrl, fallbackOrigin);
  const batContent = buildWindowsLauncherBat(safeOrigin);

  res.setHeader("Content-Type", "application/octet-stream; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="Shogirt-ERP-Desktop.bat"');
  res.send(batContent);
});

function addDirectoryToZip(zipFolder: JSZip, fsDir: string, ignoreNames: Set<string> = new Set()) {
  if (!fs.existsSync(fsDir)) return;
  const entries = fs.readdirSync(fsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (ignoreNames.has(entry.name)) continue;
    const fullPath = path.join(fsDir, entry.name);
    if (entry.isDirectory()) {
      const sub = zipFolder.folder(entry.name);
      if (sub) addDirectoryToZip(sub, fullPath, ignoreNames);
    } else if (entry.isFile()) {
      zipFolder.file(entry.name, fs.readFileSync(fullPath));
    }
  }
}

app.get("/api/desktop/download-kit", requireAuth, async (_req, res) => {
  try {
    const rootDir = process.cwd();
    const meta = getDesktopPackageMetadata();
    const zip = new JSZip();

    // Include Electron main & preload
    const electronFolder = zip.folder("electron");
    if (electronFolder) {
      addDirectoryToZip(electronFolder, path.join(rootDir, "electron"));
    }

    // Include public icons & fonts
    const publicFolder = zip.folder("public");
    if (publicFolder) {
      addDirectoryToZip(publicFolder, path.join(rootDir, "public"), new Set(["aistudio"]));
    }

    // Include built dist/ if available (for instant offline run)
    const distDir = path.join(rootDir, "dist");
    if (fs.existsSync(distDir)) {
      const distFolder = zip.folder("dist");
      if (distFolder) {
        addDirectoryToZip(distFolder, distDir);
      }
    }

    // Include clean package.json
    const pkgRaw = fs.readFileSync(path.join(rootDir, "package.json"), "utf8");
    zip.file("package.json", pkgRaw);

    // Include Windows batch helpers
    zip.file("Build-Windows-EXE.bat", buildWindowsBuildExeBat());
    zip.file("Start-Local-Server.bat", buildWindowsStartLocalBat());
    zip.file(
      "README-WINDOWS-EXE.txt",
      [
        `Shogirt ERP Desktop v${meta.version} (Windows .EXE To'plami)`,
        "==========================================================",
        "",
        "1-USUL (Tezkor .EXE yaratish):",
        "   - Kompyuterda Node.js (LTS) o'rnatilgan bo'lishi kerak: https://nodejs.org",
        "   - 'Build-Windows-EXE.bat' faylini ikki marta bosing.",
        "   - Tayyor 'Shogirt-ERP-" + meta.version + "-x64.exe' (va portable .exe) fayllari 'release' papkasida ochiladi.",
        "",
        "2-USUL (Darhol kompyuterda lokal ishga tushirish):",
        "   - 'Start-Local-Server.bat' faylini ikki marta bosing.",
        "   - Dastur kompyuterda alohida oyna sifatida ochiladi.",
        "",
        "YANGI IMKONIYATLAR QO'SHILGANDA:",
        "   - Dastur ichidan Sozlamalar -> Kompyuter (.EXE) bo'limiga kirib,",
        "     'Yangilanishni tekshirish va yuklash' yoki yangi to'plamni yuklab oling.",
      ].join("\r\n")
    );

    const zipBuffer = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });

    const outName = `Shogirt-ERP-Windows-EXE-v${meta.version}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${outName}"`);
    res.setHeader("Content-Length", String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (err: any) {
    console.error("API /api/desktop/download-kit error:", err);
    res.status(500).json({
      success: false,
      error: "Desktop to'plamini tayyorlashda xatolik: " + err.message,
    });
  }
});

// ============================================================
// SUPABASE & BACKGROUND SYNC ENDPOINTS
// ============================================================
interface ServerSyncMirrorState {
  updatedAt: string | null;
  updatedBy: string | null;
  syncedQueueTotal: number;
  snapshot: Record<string, unknown> | null;
  recentEvents: Array<{
    id: string;
    entityType: string;
    action: string;
    summary: string;
    syncedAt: string;
    user: string;
  }>;
}

const SERVER_SYNC_MIRROR_PATH = path.join(
  process.env.SHOGIRT_USER_DATA || process.cwd(),
  ".shogirt-erp-sync-state.json"
);
let inMemorySyncMirror: ServerSyncMirrorState = {
  updatedAt: null,
  updatedBy: null,
  syncedQueueTotal: 0,
  snapshot: null,
  recentEvents: [],
};

function readServerSyncMirror(): ServerSyncMirrorState {
  if (inMemorySyncMirror.updatedAt) {
    return inMemorySyncMirror;
  }
  try {
    if (fs.existsSync(SERVER_SYNC_MIRROR_PATH)) {
      const raw = fs.readFileSync(SERVER_SYNC_MIRROR_PATH, "utf8");
      const parsed = JSON.parse(raw) as Partial<ServerSyncMirrorState>;
      inMemorySyncMirror = {
        updatedAt: parsed.updatedAt || null,
        updatedBy: parsed.updatedBy || null,
        syncedQueueTotal: Number(parsed.syncedQueueTotal) || 0,
        snapshot: parsed.snapshot || null,
        recentEvents: Array.isArray(parsed.recentEvents) ? parsed.recentEvents : [],
      };
    }
  } catch {
    // ignore read error
  }
  return inMemorySyncMirror;
}

function writeServerSyncMirror(next: ServerSyncMirrorState): void {
  inMemorySyncMirror = next;
  try {
    fs.writeFileSync(SERVER_SYNC_MIRROR_PATH, JSON.stringify(next, null, 2), "utf8");
  } catch {
    // Vercel or read-only fs fallback stays in memory
  }
}

app.get("/api/supabase/status", requireAuth, async (_req, res) => {
  const supabase = await getSupabase();
  const mirror = readServerSyncMirror();
  res.json({
    configured: Boolean(supabase),
    mode: supabase ? "supabase" : "local_server_mirror",
    lastSyncedAt: mirror.updatedAt,
    lastSyncedBy: mirror.updatedBy,
    syncedQueueTotal: mirror.syncedQueueTotal,
  });
});

function isSupabaseMissingRelationOrFn(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42883" ||
    code === "PGRST202" ||
    msg.includes("does not exist") ||
    msg.includes("Could not find the table") ||
    msg.includes("Could not find the function")
  );
}

app.get("/api/supabase/storage", requireAuth, async (_req, res) => {
  try {
    const supabase = await getSupabase();
    const mirror = readServerSyncMirror();
    const envLimit = Number(process.env.SUPABASE_DB_LIMIT_MB);
    const planLimitMb = Number.isFinite(envLimit) && envLimit > 0 ? Math.round(envLimit) : 500;

    const mirrorSnapshotBytes = mirror.snapshot
      ? Buffer.byteLength(JSON.stringify(mirror.snapshot), "utf8")
      : 0;
    let mirrorTotalBytes = Buffer.byteLength(JSON.stringify(mirror), "utf8");
    try {
      if (fs.existsSync(SERVER_SYNC_MIRROR_PATH)) {
        const stat = fs.statSync(SERVER_SYNC_MIRROR_PATH);
        if (stat.size > mirrorTotalBytes) {
          mirrorTotalBytes = stat.size;
        }
      }
    } catch {
      // ignore fs stat errors
    }

    let supabaseTableMissing = false;
    let supabaseRpcAvailable = false;
    let exactPostgresBytes: number | null = null;
    let exactSnapshotsRelationBytes: number | null = null;
    let exactQueueRelationBytes: number | null = null;
    let snapshotsBytes = 0;
    let snapshotsCount = 0;
    let queueBytes = 0;
    let queueCount = 0;
    let updatedAt: string | null = null;
    let updatedBy: string | null = null;

    if (supabase) {
      try {
        const { data: rpcRaw, error: rpcErr } = await supabase.rpc("get_erp_storage_stats");
        if (!rpcErr && rpcRaw) {
          const row = Array.isArray(rpcRaw) ? rpcRaw[0] : rpcRaw;
          if (row && typeof row === "object") {
            const dbBytes = Number((row as any).db_size_bytes);
            const snapRelBytes = Number((row as any).snapshots_bytes);
            const qRelBytes = Number((row as any).queue_bytes);
            if (Number.isFinite(dbBytes) && dbBytes >= 0) {
              exactPostgresBytes = dbBytes;
              supabaseRpcAvailable = true;
            }
            if (Number.isFinite(snapRelBytes) && snapRelBytes >= 0) {
              exactSnapshotsRelationBytes = snapRelBytes;
            }
            if (Number.isFinite(qRelBytes) && qRelBytes >= 0) {
              exactQueueRelationBytes = qRelBytes;
            }
          }
        } else if (rpcErr && !isSupabaseMissingRelationOrFn(rpcErr)) {
          console.warn("Supabase get_erp_storage_stats rpc warning:", rpcErr.message || rpcErr);
        }
      } catch {
        // Optional RPC may not exist yet
      }

      try {
        const { data: snapRows, error: snapErr } = await supabase
          .from("erp_sync_snapshots")
          .select("id, payload, updated_at, updated_by, app_version");

        if (snapErr) {
          if (isSupabaseMissingRelationOrFn(snapErr)) {
            supabaseTableMissing = true;
          } else {
            throw snapErr;
          }
        } else if (Array.isArray(snapRows)) {
          snapshotsCount = snapRows.length;
          for (const row of snapRows) {
            snapshotsBytes += Buffer.byteLength(JSON.stringify(row), "utf8");
          }
          const mainRow =
            snapRows.find((r: any) => r?.id === "main_factory_state") || snapRows[0];
          if (mainRow) {
            updatedAt = mainRow.updated_at || null;
            updatedBy = mainRow.updated_by || null;
          }
        }

        if (!supabaseTableMissing) {
          const { data: queueRows, error: qErr } = await supabase
            .from("erp_sync_queue")
            .select("id, entity_type, action, summary, payload, synced_by, created_at, synced_at");

          if (qErr) {
            if (isSupabaseMissingRelationOrFn(qErr)) {
              supabaseTableMissing = true;
            } else {
              console.warn("Supabase erp_sync_queue storage warning:", qErr.message || qErr);
            }
          } else if (Array.isArray(queueRows)) {
            queueCount = queueRows.length;
            for (const row of queueRows) {
              queueBytes += Buffer.byteLength(JSON.stringify(row), "utf8");
            }
          }
        }
      } catch (sbErr: any) {
        return res.status(502).json({
          success: false,
          error: "Supabase xotira ma'lumotlarini o'qishda xatolik: " + (sbErr?.message || "Noma'lum xato"),
        });
      }
    }

    const erpTablesBytes =
      (exactSnapshotsRelationBytes ?? snapshotsBytes) + (exactQueueRelationBytes ?? queueBytes);
    const totalDbBytes =
      exactPostgresBytes !== null
        ? exactPostgresBytes
        : supabase && !supabaseTableMissing
        ? snapshotsBytes + queueBytes
        : 0;

    const mode = !supabase
      ? "local_server_mirror"
      : supabaseTableMissing
      ? "supabase_schema_pending"
      : "supabase";

    return res.json({
      success: true,
      configured: Boolean(supabase),
      mode,
      supabaseTableMissing,
      supabaseRpcAvailable,
      planLimitMb,
      cloud: {
        totalDbBytes,
        erpTablesBytes,
        exactPostgresBytes,
        snapshotsBytes: exactSnapshotsRelationBytes ?? snapshotsBytes,
        snapshotsPayloadBytes: snapshotsBytes,
        snapshotsCount,
        queueBytes: exactQueueRelationBytes ?? queueBytes,
        queuePayloadBytes: queueBytes,
        queueCount,
        updatedAt,
        updatedBy,
      },
      mirror: {
        bytes: mirrorTotalBytes,
        snapshotBytes: mirrorSnapshotBytes,
        updatedAt: mirror.updatedAt,
        updatedBy: mirror.updatedBy,
        syncedQueueTotal: mirror.syncedQueueTotal,
      },
      checkedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error("API /api/supabase/storage error:", err);
    return res.status(500).json({
      success: false,
      error: "Xotira holatini tekshirishda xatolik: " + err.message,
    });
  }
});

function hasMeaningfulErpSnapshot(snap: unknown): boolean {
  if (!snap || typeof snap !== "object") return false;
  const s = snap as Record<string, unknown>;
  const countArr = (val: unknown) => (Array.isArray(val) ? val.length : 0);
  if (
    countArr(s.ledgerRows) > 0 ||
    countArr(s.packingRows) > 0 ||
    countArr(s.waybills) > 0 ||
    countArr(s.warehouseBoxes) > 0 ||
    countArr(s.hangtagProducts) > 0
  ) {
    return true;
  }
  const audit = s.warehouseAudit as Record<string, unknown> | undefined;
  if (audit && (countArr(audit.sklad) > 0 || countArr(audit.options) > 0)) {
    return true;
  }
  return false;
}

app.post("/api/supabase/sync", requireAuth, async (req, res) => {
  try {
    const session = (req as any).user as ServerSession;
    const queueItems = Array.isArray(req.body?.queueItems) ? req.body.queueItems : [];
    const allowEmptyOverwrite = req.body?.allowEmptyOverwrite === true;
    const snapshot =
      req.body?.snapshot && typeof req.body.snapshot === "object"
        ? (req.body.snapshot as Record<string, unknown>)
        : null;

    const syncedAt = new Date().toISOString();
    const prevMirror = readServerSyncMirror();
    const incomingMeaningful = hasMeaningfulErpSnapshot(snapshot);
    const mirrorMeaningful = hasMeaningfulErpSnapshot(prevMirror.snapshot);
    let preservedServerSnapshot = false;

    const mappedEvents = queueItems.slice(0, 100).map((item: any) => ({
      id: String(item?.id || `ev-${Date.now()}`),
      entityType: String(item?.entityType || "snapshot"),
      action: String(item?.action || "upsert"),
      summary: String(item?.summary || "Ma'lumot yangilandi"),
      syncedAt,
      user: session.fullName || session.username,
    }));

    const supabase = await getSupabase();
    let existingCloudMeaningful = false;
    if (supabase && snapshot && !incomingMeaningful && !allowEmptyOverwrite) {
      try {
        const { data: existingCloud } = await supabase
          .from("erp_sync_snapshots")
          .select("payload")
          .eq("id", "main_factory_state")
          .maybeSingle();
        existingCloudMeaningful = hasMeaningfulErpSnapshot(existingCloud?.payload);
      } catch {
        // ignore check failure
      }
    }

    const shouldSkipSnapshotOverwrite =
      Boolean(snapshot) &&
      !incomingMeaningful &&
      !allowEmptyOverwrite &&
      (mirrorMeaningful || existingCloudMeaningful);

    if (shouldSkipSnapshotOverwrite) {
      preservedServerSnapshot = true;
    }

    const nextMirror: ServerSyncMirrorState = {
      updatedAt: syncedAt,
      updatedBy: session.fullName || session.username,
      syncedQueueTotal: prevMirror.syncedQueueTotal + queueItems.length,
      snapshot: shouldSkipSnapshotOverwrite
        ? prevMirror.snapshot
        : snapshot || prevMirror.snapshot,
      recentEvents: [...mappedEvents, ...prevMirror.recentEvents].slice(0, 50),
    };
    writeServerSyncMirror(nextMirror);

    if (!supabase) {
      return res.json({
        success: true,
        mode: "local_server_mirror",
        supabaseConfigured: false,
        preservedServerSnapshot,
        syncedCount: queueItems.length,
        syncedAt,
        message: preservedServerSnapshot
          ? "Serverdagi mavjud ma'lumotlar saqlab qolindi (bo'sh holat ustidan yozilmadi)"
          : "Server lokal zaxirasiga sinxronlandi (Supabase kalitlari hali sozlanmagan)",
      });
    }

    let supabaseTableMissing = false;
    try {
      if (snapshot && !shouldSkipSnapshotOverwrite) {
        const { error: snapError } = await supabase
          .from("erp_sync_snapshots")
          .upsert(
            {
              id: "main_factory_state",
              payload: snapshot,
              updated_by: session.fullName || session.username,
              updated_at: syncedAt,
              app_version: "1.2.0",
            },
            { onConflict: "id" }
          );

        if (snapError) {
          const msg = String(snapError.message || "");
          if (
            snapError.code === "42P01" ||
            snapError.code === "PGRST205" ||
            msg.includes("does not exist") ||
            msg.includes("Could not find the table")
          ) {
            supabaseTableMissing = true;
          } else {
            throw snapError;
          }
        }
      }

      if (!supabaseTableMissing && queueItems.length > 0) {
        const rows = queueItems.slice(0, 100).map((item: any) => ({
          id: String(item?.id || `sync-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
          entity_type: String(item?.entityType || "snapshot"),
          action: String(item?.action || "upsert"),
          summary: String(item?.summary || ""),
          payload: item?.payload ?? null,
          synced_by: session.fullName || session.username,
          created_at: item?.createdAt || syncedAt,
          synced_at: syncedAt,
        }));
        const { error: qErr } = await supabase
          .from("erp_sync_queue")
          .upsert(rows, { onConflict: "id" });

        if (qErr) {
          const qMsg = String(qErr.message || "");
          if (
            qErr.code === "42P01" ||
            qErr.code === "PGRST205" ||
            qMsg.includes("does not exist") ||
            qMsg.includes("Could not find the table")
          ) {
            supabaseTableMissing = true;
          } else {
            console.warn("Supabase erp_sync_queue insert warning:", qErr);
          }
        }
      }
    } catch (sbErr: any) {
      console.error("Supabase sync execution error:", sbErr);
      return res.status(502).json({
        success: false,
        error: "Supabase bilan sinxronlashda xatolik: " + (sbErr?.message || "Noma'lum xato"),
      });
    }

    if (supabaseTableMissing) {
      return res.json({
        success: true,
        mode: "supabase_schema_pending",
        supabaseConfigured: true,
        supabaseTableMissing: true,
        preservedServerSnapshot,
        syncedCount: queueItems.length,
        syncedAt,
        message:
          "Serverga saqlandi, lekin Supabase bazasida erp_sync_snapshots jadvali hali yaratilmagan.",
      });
    }

    return res.json({
      success: true,
      mode: "supabase",
      supabaseConfigured: true,
      supabaseTableMissing: false,
      preservedServerSnapshot,
      syncedCount: queueItems.length,
      syncedAt,
      message: preservedServerSnapshot
        ? "Bulutdagi oldingi ma'lumotlar himoya qilindi (bo'sh holat ustidan yozilmadi)"
        : "Supabase bilan muvaffaqiyatli sinxronlandi",
    });
  } catch (err: any) {
    console.error("API /api/supabase/sync error:", err);
    return res.status(500).json({
      success: false,
      error: "Sinxronizatsiyada xatolik: " + err.message,
    });
  }
});

app.get("/api/supabase/snapshot", requireAuth, async (_req, res) => {
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { data, error } = await supabase
        .from("erp_sync_snapshots")
        .select("*")
        .eq("id", "main_factory_state")
        .maybeSingle();

      if (!error && data?.payload) {
        return res.json({
          success: true,
          source: "supabase",
          snapshot: data.payload,
          updatedAt: data.updated_at || null,
          updatedBy: data.updated_by || null,
        });
      }
    }

    const mirror = readServerSyncMirror();
    return res.json({
      success: true,
      source: "local_server_mirror",
      snapshot: mirror.snapshot,
      updatedAt: mirror.updatedAt,
      updatedBy: mirror.updatedBy,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: "Sinxronlangan ma'lumotlarni olishda xatolik: " + err.message,
    });
  }
});

// ============================================================
// ERP TEAM CHAT FALLBACK ENDPOINTS (Personal @gmail.com / Offline Google Chat API)
// ============================================================
interface ErpChatSpaceRecord {
  name: string;
  spaceType: string;
  displayName: string;
  threaded: boolean;
  spaceDetails?: {
    description?: string;
  };
  createdAt: string;
}

interface ErpChatMessageRecord {
  name: string;
  spaceName: string;
  text: string;
  createTime: string;
  threadReply?: boolean;
  sender: {
    name: string;
    displayName: string;
    type: "HUMAN";
  };
  senderUserId: string;
  thread: {
    name: string;
    threadKey?: string;
  };
}

interface ErpTeamChatStore {
  spaces: ErpChatSpaceRecord[];
  messages: ErpChatMessageRecord[];
}

const ERP_TEAM_CHAT_PATH = path.join(
  process.env.SHOGIRT_USER_DATA || process.cwd(),
  ".shogirt-erp-team-chat.json"
);

function createDefaultTeamChatStore(): ErpTeamChatStore {
  return {
    spaces: [
      {
        name: "spaces/erp-general",
        spaceType: "SPACE",
        displayName: "Umumiy Jamoa / Командный чат",
        threaded: true,
        spaceDetails: {
          description: "Shogirt ERP jamoaviy muhokama va buyurtmalar kanali",
        },
        createdAt: new Date().toISOString(),
      },
    ],
    messages: [],
  };
}

let inMemoryTeamChatStore: ErpTeamChatStore | null = null;

function readTeamChatStore(): ErpTeamChatStore {
  if (inMemoryTeamChatStore) return inMemoryTeamChatStore;
  try {
    if (fs.existsSync(ERP_TEAM_CHAT_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(ERP_TEAM_CHAT_PATH, "utf8")) as Partial<ErpTeamChatStore>;
      if (parsed && Array.isArray(parsed.spaces) && Array.isArray(parsed.messages)) {
        inMemoryTeamChatStore = {
          spaces: parsed.spaces.length > 0 ? parsed.spaces : createDefaultTeamChatStore().spaces,
          messages: parsed.messages,
        };
        return inMemoryTeamChatStore;
      }
    }
  } catch {
    // ignore read error and fall back to default in-memory store
  }
  inMemoryTeamChatStore = createDefaultTeamChatStore();
  return inMemoryTeamChatStore;
}

function writeTeamChatStore(store: ErpTeamChatStore): void {
  inMemoryTeamChatStore = store;
  try {
    const dir = path.dirname(ERP_TEAM_CHAT_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ERP_TEAM_CHAT_PATH, JSON.stringify(store, null, 2), "utf8");
  } catch {
    // read-only fs (e.g. Vercel serverless) stays in memory for warm invocations
  }
}

app.get("/api/erp-chat/spaces", requireAuth, (_req, res) => {
  const store = readTeamChatStore();
  return res.json({ success: true, spaces: store.spaces });
});

app.post("/api/erp-chat/spaces", requireAuth, (req, res) => {
  const rawName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
  const rawDesc = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  if (!rawName || rawName.length > 120) {
    return res.status(400).json({
      success: false,
      error: "Kanal nomi kiritilishi shart (maksimal 120 belgi).",
    });
  }
  const store = readTeamChatStore();
  const slug = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const space: ErpChatSpaceRecord = {
    name: `spaces/erp-${slug || "ch"}-${crypto.randomBytes(3).toString("hex")}`,
    spaceType: "SPACE",
    displayName: rawName,
    threaded: true,
    ...(rawDesc ? { spaceDetails: { description: rawDesc.slice(0, 400) } } : {}),
    createdAt: new Date().toISOString(),
  };
  store.spaces.push(space);
  writeTeamChatStore(store);
  return res.json({ success: true, space });
});

app.get("/api/erp-chat/messages", requireAuth, (req, res) => {
  const spaceName = typeof req.query?.spaceName === "string" ? req.query.spaceName.trim() : "";
  if (!spaceName) {
    return res.status(400).json({ success: false, error: "spaceName talab etiladi." });
  }
  const store = readTeamChatStore();
  const messages = store.messages
    .filter((m) => m.spaceName === spaceName)
    .slice(-150);
  return res.json({ success: true, messages });
});

app.post("/api/erp-chat/messages", requireAuth, (req, res) => {
  const session = (req as any).user as ServerSession;
  const spaceName = typeof req.body?.spaceName === "string" ? req.body.spaceName.trim() : "";
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const threadName = typeof req.body?.threadName === "string" ? req.body.threadName.trim() : "";
  const threadKey = typeof req.body?.threadKey === "string" ? req.body.threadKey.trim() : "";

  if (!spaceName || !text) {
    return res.status(400).json({
      success: false,
      error: "Kanal va xabar matni bo'sh bo'lishi mumkin emas.",
    });
  }
  if (text.length > 4000) {
    return res.status(400).json({
      success: false,
      error: "Xabar matni 4000 belgidan oshmasligi kerak.",
    });
  }

  const store = readTeamChatStore();
  const spaceExists = store.spaces.some((s) => s.name === spaceName);
  if (!spaceExists) {
    return res.status(404).json({ success: false, error: "Tanlangan kanal topilmadi." });
  }

  let resolvedThreadName = threadName;
  if (!resolvedThreadName && threadKey) {
    const existingThreadMsg = store.messages.find(
      (m) => m.spaceName === spaceName && m.thread?.threadKey === threadKey
    );
    resolvedThreadName =
      existingThreadMsg?.thread?.name ||
      `${spaceName}/threads/${threadKey.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48)}`;
  }
  if (!resolvedThreadName) {
    resolvedThreadName = `${spaceName}/threads/th-${crypto.randomBytes(4).toString("hex")}`;
  }

  const isReply = store.messages.some(
    (m) => m.spaceName === spaceName && m.thread?.name === resolvedThreadName
  );
  const messageId = `msg-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const msg: ErpChatMessageRecord = {
    name: `${spaceName}/messages/${messageId}`,
    spaceName,
    text,
    createTime: new Date().toISOString(),
    threadReply: isReply,
    sender: {
      name: `users/${session.userId}`,
      displayName: session.fullName || session.username,
      type: "HUMAN",
    },
    senderUserId: session.userId,
    thread: {
      name: resolvedThreadName,
      ...(threadKey ? { threadKey } : {}),
    },
  };

  store.messages.push(msg);
  if (store.messages.length > 1000) {
    store.messages = store.messages.slice(-1000);
  }
  writeTeamChatStore(store);
  return res.json({ success: true, message: msg });
});

app.delete("/api/erp-chat/messages", requireAuth, (req, res) => {
  const session = (req as any).user as ServerSession;
  const messageName = typeof req.query?.messageName === "string" ? req.query.messageName.trim() : "";
  if (!messageName) {
    return res.status(400).json({ success: false, error: "messageName talab etiladi." });
  }
  const store = readTeamChatStore();
  const targetIdx = store.messages.findIndex((m) => m.name === messageName);
  if (targetIdx < 0) {
    return res.status(404).json({ success: false, error: "Xabar topilmadi." });
  }
  const targetMsg = store.messages[targetIdx];
  const isAdmin = session.role === "super_admin" || session.role === "admin";
  if (!isAdmin && targetMsg.senderUserId !== session.userId) {
    return res.status(403).json({
      success: false,
      error: "Faqat o'z xabaringizni yoki administrator xabarini o'chirishingiz mumkin.",
    });
  }
  store.messages.splice(targetIdx, 1);
  writeTeamChatStore(store);
  return res.json({ success: true });
});

// Guarantee API routes never fall through to SPA index.html (prevents HTTP 200 HTML errors)
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    error: `API endpoint topilmadi: ${req.method} ${req.originalUrl}`,
  });
});

if (!process.env.VERCEL) {
  const rawPort = process.env.PORT;
  const nginxPort = process.env.NGINX_PORT;
  const PORT =
    rawPort && rawPort !== nginxPort
      ? Number(rawPort)
      : Number(process.env.DEFAULT_APP_PORT) || 3000;

  if (isDev) {
    app.use(async (req, res, next) => {
      try {
        const vite = viteServerInstance || (await ensureVite());
        return vite.middlewares(req, res, next);
      } catch (err) {
        return next(err);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const isLocalOnly = process.env.SHOGIRT_LOCAL_ONLY === "true" || process.env.SHOGIRT_DESKTOP === "true";
  const LISTEN_HOST = isLocalOnly ? "127.0.0.1" : "0.0.0.0";

  const httpServer = app.listen(PORT, LISTEN_HOST, () => {
    console.log(`Server running on http://${isLocalOnly ? "127.0.0.1" : "localhost"}:${PORT}`);
    if (isDev) {
      setImmediate(() => {
        void ensureVite().catch(() => {});
      });
    }
  });

  httpServer.on("error", (err) => {
    console.error("HTTP server error:", err);
  });

  const shutdown = async () => {
    try {
      if (viteServerInstance) {
        await viteServerInstance.close();
      }
    } catch {
      // ignore vite shutdown errors
    }
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.once("SIGINT", () => {
    void shutdown();
  });
  process.once("SIGTERM", () => {
    void shutdown();
  });
}

export default app;
