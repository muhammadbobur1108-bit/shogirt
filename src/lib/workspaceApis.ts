import { invalidateWorkspaceAccessToken, WORKSPACE_PROJECT_ID } from './workspaceAuth';
import { getAuthHeaders } from './authClient';

export class WorkspaceApiError extends Error {
  status: number;
  code?: string;
  isChatAppNotFound: boolean;
  isUnauthorized: boolean;
  isPermissionDenied: boolean;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'WorkspaceApiError';
    this.status = status;
    this.code = code;
    const lower = message.toLowerCase();
    this.isUnauthorized = status === 401;
    this.isPermissionDenied =
      status === 403 ||
      code === 'PERMISSION_DENIED' ||
      lower.includes('permission denied') ||
      lower.includes('does not have permission') ||
      lower.includes('insufficient');
    this.isChatAppNotFound =
      status === 404 &&
      (lower.includes('google chat app not found') || lower.includes('chat app'));
  }
}

export const CHAT_CONSOLE_CONFIG_URL = `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${WORKSPACE_PROJECT_ID}`;

export async function workspaceFetch<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });

  if (res.status === 204) {
    return {} as T;
  }

  let data: any = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: { message: text || res.statusText } };
  }

  if (!res.ok) {
    if (res.status === 401) {
      invalidateWorkspaceAccessToken();
    }
    const errMsg =
      data?.error?.message ||
      data?.error_description ||
      data?.message ||
      `HTTP ${res.status}: ${res.statusText}`;
    const errCode = data?.error?.status || String(data?.error?.code || res.status);
    throw new WorkspaceApiError(errMsg, res.status, errCode);
  }

  return data as T;
}

// =====================
// 1. GOOGLE CHAT API
// =====================

export interface ChatSpace {
  name: string; // e.g. "spaces/AAAA..."
  type?: string;
  spaceType?: 'SPACE' | 'GROUP_CHAT' | 'DIRECT_MESSAGE' | string;
  displayName?: string;
  singleUserBotDm?: boolean;
  threaded?: boolean;
  spaceDetails?: {
    description?: string;
    guidelines?: string;
  };
}

export interface ChatMembership {
  name: string; // e.g. "spaces/AAA/members/123"
  state?: 'JOINED' | 'INVITED' | 'NOT_A_MEMBER' | string;
  role?: 'ROLE_MEMBER' | 'ROLE_MANAGER' | string;
  createTime?: string;
  member?: {
    name?: string; // e.g. "users/123456789"
    displayName?: string;
    domainId?: string;
    type?: 'HUMAN' | 'BOT' | string;
  };
}

export interface ChatMessage {
  name: string; // e.g. "spaces/AAA/messages/BBB"
  text?: string;
  formattedText?: string;
  createTime?: string;
  lastUpdateTime?: string;
  threadReply?: boolean;
  sender?: {
    name?: string;
    displayName?: string;
    type?: 'HUMAN' | 'BOT' | string;
  };
  thread?: {
    name?: string;
    threadKey?: string;
  };
  emojiReactionSummaries?: Array<{
    emoji?: { unicode?: string };
    reactionCount?: number;
  }>;
}

export interface SendChatMessageOptions {
  threadName?: string;
  threadKey?: string;
}

export async function listChatSpaces(accessToken: string): Promise<ChatSpace[]> {
  const data = await workspaceFetch<{ spaces?: ChatSpace[] }>(
    'https://chat.googleapis.com/v1/spaces?pageSize=50',
    accessToken
  );
  return data.spaces || [];
}

export async function createChatSpace(
  accessToken: string,
  displayName: string,
  description?: string
): Promise<ChatSpace> {
  return workspaceFetch<ChatSpace>(
    'https://chat.googleapis.com/v1/spaces',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        spaceType: 'SPACE',
        displayName: displayName.trim(),
        ...(description?.trim() ? { spaceDetails: { description: description.trim() } } : {}),
      }),
    }
  );
}

export async function listChatMemberships(
  accessToken: string,
  spaceName: string
): Promise<ChatMembership[]> {
  const data = await workspaceFetch<{ memberships?: ChatMembership[] }>(
    `https://chat.googleapis.com/v1/${spaceName}/members?pageSize=100`,
    accessToken
  );
  return data.memberships || [];
}

export async function listChatMessages(
  accessToken: string,
  spaceName: string,
  pageSize = 100
): Promise<ChatMessage[]> {
  const data = await workspaceFetch<{ messages?: ChatMessage[] }>(
    `https://chat.googleapis.com/v1/${spaceName}/messages?pageSize=${pageSize}&orderBy=createTime desc`,
    accessToken
  );
  return [...(data.messages || [])].reverse();
}

export async function sendChatMessage(
  accessToken: string,
  spaceName: string,
  text: string,
  options?: SendChatMessageOptions
): Promise<ChatMessage> {
  const threadName = options?.threadName?.trim();
  const threadKey = options?.threadKey?.trim();
  const hasThreadTarget = Boolean(threadName || threadKey);
  const query = hasThreadTarget
    ? '?messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD'
    : '';

  const payload: Record<string, any> = { text };
  if (threadName) {
    payload.thread = { name: threadName };
  } else if (threadKey) {
    payload.thread = { threadKey };
  }

  return workspaceFetch<ChatMessage>(
    `https://chat.googleapis.com/v1/${spaceName}/messages${query}`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteChatMessage(
  accessToken: string,
  messageName: string
): Promise<void> {
  await workspaceFetch<void>(
    `https://chat.googleapis.com/v1/${messageName}`,
    accessToken,
    { method: 'DELETE' }
  );
}

// =====================
// 2. GOOGLE TASKS API
// =====================

export interface GoogleTaskList {
  id: string;
  title: string;
  updated?: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  completed?: string;
  updated?: string;
  parent?: string;
  position?: string;
}

export async function listTaskLists(accessToken: string): Promise<GoogleTaskList[]> {
  const data = await workspaceFetch<{ items?: GoogleTaskList[] }>(
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=50',
    accessToken
  );
  return data.items || [];
}

export async function createTaskList(
  accessToken: string,
  title: string
): Promise<GoogleTaskList> {
  return workspaceFetch<GoogleTaskList>(
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ title: title.trim() }),
    }
  );
}

export async function listTasks(
  accessToken: string,
  tasklistId: string
): Promise<GoogleTaskItem[]> {
  const data = await workspaceFetch<{ items?: GoogleTaskItem[] }>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      tasklistId
    )}/tasks?showCompleted=true&showHidden=true&maxResults=100`,
    accessToken
  );
  return data.items || [];
}

export async function createTask(
  accessToken: string,
  tasklistId: string,
  payload: { title: string; notes?: string; due?: string }
): Promise<GoogleTaskItem> {
  const body: Record<string, string> = { title: payload.title.trim() };
  if (payload.notes?.trim()) body.notes = payload.notes.trim();
  if (payload.due?.trim()) {
    // Google Tasks requires RFC 3339 timestamp e.g. 2026-11-25T00:00:00.000Z
    body.due = payload.due.includes('T')
      ? payload.due
      : `${payload.due}T00:00:00.000Z`;
  }

  return workspaceFetch<GoogleTaskItem>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(tasklistId)}/tasks`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
}

export async function updateTask(
  accessToken: string,
  tasklistId: string,
  taskId: string,
  updates: Partial<Pick<GoogleTaskItem, 'title' | 'notes' | 'status' | 'due'>>
): Promise<GoogleTaskItem> {
  const body: Record<string, any> = {};
  if (updates.title !== undefined) body.title = updates.title;
  if (updates.notes !== undefined) body.notes = updates.notes;
  if (updates.status !== undefined) {
    body.status = updates.status;
    if (updates.status === 'needsAction') {
      body.completed = null;
    }
  }
  if (updates.due !== undefined) {
    body.due = updates.due
      ? updates.due.includes('T')
        ? updates.due
        : `${updates.due}T00:00:00.000Z`
      : null;
  }

  return workspaceFetch<GoogleTaskItem>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      tasklistId
    )}/tasks/${encodeURIComponent(taskId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
}

export async function deleteTask(
  accessToken: string,
  tasklistId: string,
  taskId: string
): Promise<void> {
  await workspaceFetch<void>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      tasklistId
    )}/tasks/${encodeURIComponent(taskId)}`,
    accessToken,
    { method: 'DELETE' }
  );
}

// =============================
// 3. GOOGLE DOCS & DRIVE API
// =============================

export interface DriveDocSummary {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

export interface GoogleDocDetail {
  documentId: string;
  title: string;
  revisionId?: string;
  body?: {
    content?: any[];
  };
}

export async function listGoogleDocs(
  accessToken: string,
  searchQuery?: string
): Promise<DriveDocSummary[]> {
  let q = "mimeType='application/vnd.google-apps.document' and trashed=false";
  if (searchQuery && searchQuery.trim()) {
    const escaped = searchQuery.trim().replace(/'/g, "\\'");
    q += ` and name contains '${escaped}'`;
  }
  const params = new URLSearchParams({
    q,
    pageSize: '40',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,modifiedTime,webViewLink,owners(displayName,emailAddress))',
  });
  const data = await workspaceFetch<{ files?: DriveDocSummary[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  return data.files || [];
}

export async function getGoogleDoc(
  accessToken: string,
  documentId: string
): Promise<GoogleDocDetail> {
  return workspaceFetch<GoogleDocDetail>(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
    accessToken
  );
}

export function extractDocPlainText(doc: GoogleDocDetail): {
  text: string;
  endIndex: number;
} {
  const elements = doc.body?.content || [];
  const chunks: string[] = [];
  let maxEndIndex = 1;

  for (const el of elements) {
    if (typeof el.endIndex === 'number' && el.endIndex > maxEndIndex) {
      maxEndIndex = el.endIndex;
    }
    if (el.paragraph?.elements) {
      const line = el.paragraph.elements
        .map((pe: any) => pe.textRun?.content || '')
        .join('');
      chunks.push(line);
    } else if (el.table?.tableRows) {
      for (const row of el.table.tableRows) {
        const rowCells = (row.tableCells || []).map((cell: any) =>
          (cell.content || [])
            .map((c: any) =>
              (c.paragraph?.elements || [])
                .map((pe: any) => pe.textRun?.content || '')
                .join('')
                .trim()
            )
            .filter(Boolean)
            .join(' ')
        );
        chunks.push(rowCells.join(' | ') + '\n');
      }
    }
  }

  return {
    text: chunks.join(''),
    endIndex: Math.max(1, maxEndIndex - 1),
  };
}

export async function createGoogleDoc(
  accessToken: string,
  title: string,
  initialBodyText?: string
): Promise<GoogleDocDetail> {
  const created = await workspaceFetch<GoogleDocDetail>(
    'https://docs.googleapis.com/v1/documents',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ title: title.trim() }),
    }
  );

  if (initialBodyText && initialBodyText.trim()) {
    await workspaceFetch(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
        created.documentId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: initialBodyText,
              },
            },
          ],
        }),
      }
    );
    return getGoogleDoc(accessToken, created.documentId);
  }

  return created;
}

export async function batchUpdateGoogleDoc(
  accessToken: string,
  documentId: string,
  requests: any[]
): Promise<any> {
  return workspaceFetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ requests }),
    }
  );
}

export async function appendTextToGoogleDoc(
  accessToken: string,
  documentId: string,
  textToAppend: string
): Promise<GoogleDocDetail> {
  const current = await getGoogleDoc(accessToken, documentId);
  const { text, endIndex } = extractDocPlainText(current);
  const prefix = text.length > 0 && !text.endsWith('\n') ? '\n' : '';

  await workspaceFetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: Math.max(1, endIndex) },
              text: `${prefix}${textToAppend}`,
            },
          },
        ],
      }),
    }
  );

  return getGoogleDoc(accessToken, documentId);
}

export async function replaceGoogleDocContent(
  accessToken: string,
  documentId: string,
  newContent: string
): Promise<GoogleDocDetail> {
  const current = await getGoogleDoc(accessToken, documentId);
  const { endIndex } = extractDocPlainText(current);
  const requests: any[] = [];

  if (endIndex > 1) {
    requests.push({
      deleteContentRange: {
        range: {
          startIndex: 1,
          endIndex,
        },
      },
    });
  }

  if (newContent.length > 0) {
    requests.push({
      insertText: {
        location: { index: 1 },
        text: newContent,
      },
    });
  }

  if (requests.length > 0) {
    await workspaceFetch(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
        documentId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );
  }

  return getGoogleDoc(accessToken, documentId);
}

export async function trashGoogleDoc(
  accessToken: string,
  documentId: string
): Promise<void> {
  await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(documentId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ trashed: true }),
    }
  );
}

// ==============================
// 4. GOOGLE SHEETS & DRIVE API
// ==============================

export interface DriveSpreadsheetSummary {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

export interface SheetTabMetadata {
  properties: {
    sheetId: number;
    title: string;
    index: number;
    gridProperties?: {
      rowCount?: number;
      columnCount?: number;
      frozenRowCount?: number;
    };
  };
}

export interface GoogleSpreadsheetMetadata {
  spreadsheetId: string;
  spreadsheetUrl?: string;
  properties: {
    title: string;
    locale?: string;
    timeZone?: string;
  };
  sheets: SheetTabMetadata[];
}

export interface SheetValuesResponse {
  range?: string;
  majorDimension?: 'ROWS' | 'COLUMNS';
  values?: any[][];
}

export function extractSpreadsheetId(urlOrId: string): string {
  const trimmed = (urlOrId || '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  const openIdMatch = trimmed.match(/[?&]id=([a-zA-Z0-9-_]+)/);
  if (openIdMatch?.[1]) return openIdMatch[1];
  return trimmed;
}

export function getGoogleSheetWebUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

export function formatA1Range(sheetTitle: string, cellRange?: string): string {
  const safeTitle = `'${sheetTitle.replace(/'/g, "''")}'`;
  return cellRange ? `${safeTitle}!${cellRange}` : safeTitle;
}

export async function listGoogleSpreadsheets(
  accessToken: string,
  searchQuery?: string
): Promise<DriveSpreadsheetSummary[]> {
  let q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
  if (searchQuery && searchQuery.trim()) {
    const escaped = searchQuery.trim().replace(/'/g, "\\'");
    q += ` and name contains '${escaped}'`;
  }
  const params = new URLSearchParams({
    q,
    pageSize: '100',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,modifiedTime,webViewLink,owners(displayName,emailAddress))',
  });
  const data = await workspaceFetch<{ files?: DriveSpreadsheetSummary[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  return data.files || [];
}

export async function deleteGoogleSpreadsheet(
  accessToken: string,
  spreadsheetId: string
): Promise<void> {
  const encodedId = encodeURIComponent(spreadsheetId);
  try {
    await workspaceFetch(
      `https://www.googleapis.com/drive/v3/files/${encodedId}`,
      accessToken,
      { method: 'DELETE' }
    );
  } catch (err: any) {
    // Fallback to moving file to Trash if permanent delete is restricted (e.g. shared Drive permissions)
    if (err?.status === 403) {
      await workspaceFetch(
        `https://www.googleapis.com/drive/v3/files/${encodedId}`,
        accessToken,
        {
          method: 'PATCH',
          body: JSON.stringify({ trashed: true }),
        }
      );
      return;
    }
    throw err;
  }
}

export async function deleteGoogleSpreadsheetsBulk(
  accessToken: string,
  spreadsheetIds: string[]
): Promise<{
  deletedIds: string[];
  failed: Array<{ id: string; error: string }>;
}> {
  const uniqueIds = Array.from(new Set(spreadsheetIds.map((id) => id.trim()).filter(Boolean)));
  const deletedIds: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];

  const chunkSize = 4;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const settled = await Promise.allSettled(
      chunk.map(async (id) => {
        await deleteGoogleSpreadsheet(accessToken, id);
        return id;
      })
    );
    settled.forEach((res, idx) => {
      const targetId = chunk[idx];
      if (res.status === 'fulfilled') {
        deletedIds.push(targetId);
      } else {
        failed.push({
          id: targetId,
          error: res.reason?.message || 'Delete failed',
        });
      }
    });
  }

  return { deletedIds, failed };
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<GoogleSpreadsheetMetadata> {
  const fields =
    'spreadsheetId,spreadsheetUrl,properties(title,locale,timeZone),sheets(properties(sheetId,title,index,gridProperties))';
  return workspaceFetch<GoogleSpreadsheetMetadata>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=${encodeURIComponent(fields)}`,
    accessToken
  );
}

export async function getSpreadsheetValues(
  accessToken: string,
  spreadsheetId: string,
  range: string
): Promise<any[][]> {
  const data = await workspaceFetch<SheetValuesResponse>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
    accessToken
  );
  return Array.isArray(data.values) ? data.values : [];
}

export async function createGoogleSpreadsheet(
  accessToken: string,
  title: string,
  sheetTitles: string[] = ['ERP Orders']
): Promise<GoogleSpreadsheetMetadata> {
  const body = {
    properties: {
      title: title.trim() || 'Tex ERP Orders',
    },
    sheets: sheetTitles.map((sTitle, index) => ({
      properties: {
        title: sTitle,
        index,
      },
    })),
  };

  return workspaceFetch<GoogleSpreadsheetMetadata>(
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
}

export async function updateSpreadsheetValues(
  accessToken: string,
  spreadsheetId: string,
  range: string,
  values: any[][],
  valueInputOption: 'RAW' | 'USER_ENTERED' = 'USER_ENTERED'
): Promise<any> {
  return workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}?valueInputOption=${valueInputOption}`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values,
      }),
    }
  );
}

export async function batchUpdateSpreadsheetValues(
  accessToken: string,
  spreadsheetId: string,
  data: Array<{ range: string; values: any[][] }>,
  valueInputOption: 'RAW' | 'USER_ENTERED' = 'USER_ENTERED'
): Promise<any> {
  return workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption,
        data: data.map((item) => ({
          range: item.range,
          majorDimension: 'ROWS',
          values: item.values,
        })),
      }),
    }
  );
}

export async function appendSpreadsheetValues(
  accessToken: string,
  spreadsheetId: string,
  range: string,
  values: any[][],
  valueInputOption: 'RAW' | 'USER_ENTERED' = 'USER_ENTERED'
): Promise<any> {
  return workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}:append?valueInputOption=${valueInputOption}&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values,
      }),
    }
  );
}

export async function clearSpreadsheetValues(
  accessToken: string,
  spreadsheetId: string,
  range: string
): Promise<any> {
  return workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}:clear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
}

export async function batchUpdateSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  requests: any[]
): Promise<any> {
  return workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ requests }),
    }
  );
}

// ======================================================
// 6. ERP SERVER TEAM CHAT FALLBACK (For @gmail.com / Offline Chat API)
// ======================================================

async function erpChatFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      ...getAuthHeaders(),
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || res.statusText };
  }
  if (!res.ok) {
    throw new WorkspaceApiError(
      data?.error || `HTTP ${res.status}: ${res.statusText}`,
      res.status
    );
  }
  return data as T;
}

export async function listErpChatSpaces(): Promise<ChatSpace[]> {
  const data = await erpChatFetch<{ spaces?: ChatSpace[] }>('/api/erp-chat/spaces');
  return data.spaces || [];
}

export async function createErpChatSpace(
  displayName: string,
  description?: string
): Promise<ChatSpace> {
  const data = await erpChatFetch<{ space: ChatSpace }>('/api/erp-chat/spaces', {
    method: 'POST',
    body: JSON.stringify({
      displayName: displayName.trim(),
      ...(description?.trim() ? { description: description.trim() } : {}),
    }),
  });
  return data.space;
}

export async function listErpChatMessages(spaceName: string): Promise<ChatMessage[]> {
  const data = await erpChatFetch<{ messages?: ChatMessage[] }>(
    `/api/erp-chat/messages?spaceName=${encodeURIComponent(spaceName)}`
  );
  return data.messages || [];
}

export async function sendErpChatMessage(
  spaceName: string,
  text: string,
  options?: SendChatMessageOptions
): Promise<ChatMessage> {
  const data = await erpChatFetch<{ message: ChatMessage }>('/api/erp-chat/messages', {
    method: 'POST',
    body: JSON.stringify({
      spaceName,
      text,
      ...(options?.threadName ? { threadName: options.threadName } : {}),
      ...(options?.threadKey ? { threadKey: options.threadKey } : {}),
    }),
  });
  return data.message;
}

export async function deleteErpChatMessage(messageName: string): Promise<void> {
  await erpChatFetch<{ success: boolean }>(
    `/api/erp-chat/messages?messageName=${encodeURIComponent(messageName)}`,
    { method: 'DELETE' }
  );
}
