import { AppUser, Order } from '../types';
import { ChatMembership, ChatMessage, ChatSpace } from './workspaceApis';

export interface StaffTagCandidate {
  id: string;
  displayName: string;
  roleLabel: string;
  department?: string;
  email?: string;
  chatUserResource?: string; // e.g. "users/123456789"
  source: 'chat_member' | 'erp_staff' | 'both';
}

export interface TeamThread {
  threadName: string;
  rootMessage: ChatMessage;
  replies: ChatMessage[];
  allMessages: ChatMessage[];
  latestTime: string;
  matchedOrder: Order | null;
  extractedOrderCodes: string[];
  extractedMentions: string[];
}

export interface ChatTextSegment {
  type: 'text' | 'order' | 'mention';
  value: string;
  order?: Order;
  staff?: StaffTagCandidate;
}

export function getOrderCode(order: Pick<Order, 'mosCode' | 'orderNumber'>): string {
  return (order.mosCode || order.orderNumber || '').trim();
}

export function buildOrderThreadKey(order: Pick<Order, 'mosCode' | 'orderNumber'>): string {
  const raw = getOrderCode(order)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return raw ? `tex-order-${raw}` : 'tex-order-general';
}

export function buildOrderChannelName(
  order: Pick<Order, 'mosCode' | 'orderNumber' | 'modelCode' | 'color'>
): string {
  const code = getOrderCode(order);
  const parts = [`Order ${code}`];
  if (order.modelCode?.trim()) {
    parts.push(order.modelCode.trim());
  }
  if (order.color?.trim()) {
    parts.push(order.color.trim());
  }
  return parts.join(' · ').slice(0, 96);
}

export function extractOrderFromSpace(
  space: ChatSpace,
  orders: Order[]
): Order | null {
  const haystack = `${space.displayName || ''} ${space.spaceDetails?.description || ''}`.trim();
  if (!haystack) return null;
  return findMatchedOrderForText(haystack, orders);
}

export function isOrderDiscussionSpace(
  space: ChatSpace,
  orders: Order[]
): boolean {
  if (extractOrderFromSpace(space, orders)) return true;
  const label = `${space.displayName || ''} ${space.spaceDetails?.description || ''}`;
  return /(?:^|[\s#[\]()])(?:order|zakaz|buyurtma|mos-\d+|ord-\d+)/i.test(label);
}

/**
 * Finds the best matching ERP order referenced inside a message or channel title.
 * Prefers longest order code matches so "MOS-539.7.1" wins over "MOS-539".
 */
export function findMatchedOrderForText(
  text: string,
  orders: Order[]
): Order | null {
  if (!text || orders.length === 0) return null;
  const normalized = text.toUpperCase();

  const indexed: Array<{ code: string; order: Order }> = [];
  for (const order of orders) {
    const candidates = [order.mosCode, order.orderNumber]
      .map((c) => (c || '').trim().toUpperCase())
      .filter((c) => c.length >= 2);
    for (const code of candidates) {
      indexed.push({ code, order });
    }
  }

  indexed.sort((a, b) => b.code.length - a.code.length);

  for (const { code, order } of indexed) {
    const idx = normalized.indexOf(code);
    if (idx === -1) continue;
    const before = idx === 0 ? ' ' : normalized[idx - 1];
    const after =
      idx + code.length >= normalized.length ? ' ' : normalized[idx + code.length];
    const validBefore = /[\s#[\]():,;.|/\\-]/.test(before) || before === ' ';
    const validAfter = /[\s[\]():,;.|/\\]/.test(after) || after === ' ';
    if (validBefore && validAfter) {
      return order;
    }
  }

  return null;
}

export function extractOrderCodesFromText(text: string): string[] {
  if (!text) return [];
  const matches = new Set<string>();
  const regex = /(?:^|[\s#[\](])((?:MOS|ORD|ZAK)-\d+(?:[.-]\d+)*(?:\s*[A-Z]{1,3})?)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const code = m[1].trim();
    if (code) matches.add(code);
  }
  return Array.from(matches);
}

export function extractMentionsFromText(
  text: string,
  staffRoster: StaffTagCandidate[] = []
): string[] {
  if (!text) return [];
  const found = new Set<string>();

  // Native Google Chat mentions: <users/123456>
  const userResourceRegex = /<(users\/[a-zA-Z0-9._-]+)>/g;
  let m: RegExpExecArray | null;
  while ((m = userResourceRegex.exec(text)) !== null) {
    const matched = staffRoster.find((s) => s.chatUserResource === m![1]);
    found.add(matched ? matched.displayName : m[1]);
  }

  // Known roster display names prefixed with @
  const lower = text.toLowerCase();
  for (const staff of staffRoster) {
    const token = `@${staff.displayName.toLowerCase()}`;
    if (lower.includes(token)) {
      found.add(staff.displayName);
    }
  }

  // Generic @FirstLast / @username patterns
  const atRegex = /@([A-Za-zА-Яа-яЁёЎўҚқҒғҲҳ0-9._-]{2,}(?:\s+[A-Za-zА-Яа-яЁёЎўҚқҒғҲҳ0-9._-]{2,})?)/g;
  while ((m = atRegex.exec(text)) !== null) {
    const candidate = m[1].trim();
    if (candidate) found.add(candidate);
  }

  return Array.from(found);
}

export function buildStaffTagRoster(
  memberships: ChatMembership[],
  erpUsers: AppUser[],
  orders: Order[] = []
): StaffTagCandidate[] {
  const byKey = new Map<string, StaffTagCandidate>();

  const normalizeNameKey = (name: string) =>
    name.trim().toLowerCase().replace(/\s+/g, ' ');

  for (const membership of memberships) {
    if (membership.member?.type === 'BOT') continue;
    const displayName = (membership.member?.displayName || '').trim();
    const resource = (membership.member?.name || '').trim();
    if (!displayName && !resource) continue;

    const labelName = displayName || resource;
    const key = normalizeNameKey(labelName);
    byKey.set(key, {
      id: resource || membership.name,
      displayName: labelName,
      roleLabel: membership.role === 'ROLE_MANAGER' ? 'Chat Manager' : 'Chat Member',
      chatUserResource: resource || undefined,
      source: 'chat_member',
    });
  }

  for (const user of erpUsers) {
    if (user.activeStatus === false) continue;
    const displayName = (user.fullName || user.username || '').trim();
    if (!displayName) continue;
    const key = normalizeNameKey(displayName);
    const existing = byKey.get(key);

    if (existing) {
      byKey.set(key, {
        ...existing,
        roleLabel: user.role,
        department: user.department,
        email: user.email,
        source: 'both',
      });
    } else {
      byKey.set(key, {
        id: user.id,
        displayName,
        roleLabel: user.role,
        department: user.department,
        email: user.email,
        source: 'erp_staff',
      });
    }
  }

  // Include project owners from active orders if not already in the roster
  for (const order of orders) {
    const owner = (order.projectOwnerName || '').trim();
    if (!owner) continue;
    const key = normalizeNameKey(owner);
    if (!byKey.has(key)) {
      byKey.set(key, {
        id: `owner-${key}`,
        displayName: owner,
        roleLabel: 'project_owner',
        source: 'erp_staff',
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    // Prioritize Google Chat members first, then alphabetical
    const rank = (s: StaffTagCandidate['source']) =>
      s === 'both' ? 0 : s === 'chat_member' ? 1 : 2;
    const diff = rank(a.source) - rank(b.source);
    return diff !== 0 ? diff : a.displayName.localeCompare(b.displayName);
  });
}

export function groupChatMessagesIntoThreads(
  messages: ChatMessage[],
  orders: Order[],
  staffRoster: StaffTagCandidate[] = []
): TeamThread[] {
  const buckets = new Map<string, ChatMessage[]>();

  for (const msg of messages) {
    const threadId = (msg.thread?.name || msg.name || '').trim();
    if (!threadId) continue;
    const arr = buckets.get(threadId) || [];
    arr.push(msg);
    buckets.set(threadId, arr);
  }

  const threads: TeamThread[] = [];
  for (const [threadName, group] of buckets.entries()) {
    const sorted = [...group].sort((a, b) => {
      const ta = a.createTime ? Date.parse(a.createTime) : 0;
      const tb = b.createTime ? Date.parse(b.createTime) : 0;
      return ta - tb;
    });

    const rootMessage = sorted[0];
    const replies = sorted.slice(1);
    const combinedText = sorted
      .map((m) => m.text || m.formattedText || '')
      .join('\n');

    const matchedOrder = findMatchedOrderForText(combinedText, orders);
    const extractedOrderCodes = extractOrderCodesFromText(combinedText);
    if (matchedOrder) {
      const code = getOrderCode(matchedOrder);
      if (code && !extractedOrderCodes.includes(code)) {
        extractedOrderCodes.unshift(code);
      }
    }

    const latestMsg = sorted[sorted.length - 1];
    threads.push({
      threadName,
      rootMessage,
      replies,
      allMessages: sorted,
      latestTime: latestMsg.createTime || rootMessage.createTime || '',
      matchedOrder,
      extractedOrderCodes,
      extractedMentions: extractMentionsFromText(combinedText, staffRoster),
    });
  }

  threads.sort((a, b) => {
    const ta = a.latestTime ? Date.parse(a.latestTime) : 0;
    const tb = b.latestTime ? Date.parse(b.latestTime) : 0;
    return tb - ta;
  });

  return threads;
}

export function formatTaggedOrderMessage(params: {
  order?: Order | null;
  taggedStaff: StaffTagCandidate[];
  body: string;
  senderName?: string;
  useNativeChatMentions?: boolean;
}): string {
  const lines: string[] = [];
  const headerTokens: string[] = [];

  if (params.order) {
    const code = getOrderCode(params.order);
    const meta = [
      code ? `#${code}` : '',
      params.order.modelCode?.trim() || '',
      params.order.qtyOrder
        ? `${params.order.qtyPackaging}/${params.order.qtyOrder}`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (meta) {
      headerTokens.push(`[${meta}]`);
    }
  }

  if (params.taggedStaff.length > 0) {
    const mentionStrings = params.taggedStaff.map((staff) => {
      if (params.useNativeChatMentions && staff.chatUserResource) {
        return `<${staff.chatUserResource}> (@${staff.displayName} · ${staff.roleLabel})`;
      }
      return `@${staff.displayName} (${staff.roleLabel})`;
    });
    headerTokens.push(mentionStrings.join(' '));
  }

  if (headerTokens.length > 0) {
    lines.push(headerTokens.join(' '));
  }

  const trimmedBody = params.body.trim();
  if (trimmedBody) {
    lines.push(trimmedBody);
  }

  if (params.senderName?.trim() && lines.length > 0 && params.order) {
    lines.push(`— ${params.senderName.trim()}`);
  }

  return lines.join('\n');
}

export function tokenizeChatText(
  text: string,
  orders: Order[],
  staffRoster: StaffTagCandidate[]
): ChatTextSegment[] {
  if (!text) return [];

  // Build dynamic regex combining order codes, native <users/...> mentions, and @Staff mentions
  const escapeReg = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const orderMap = new Map<string, Order>();
  const orderPatterns: string[] = [];
  for (const o of orders) {
    for (const raw of [o.mosCode, o.orderNumber]) {
      const clean = (raw || '').trim();
      if (clean.length >= 2) {
        orderMap.set(clean.toUpperCase(), o);
        orderPatterns.push(`#?${escapeReg(clean)}`);
      }
    }
  }
  orderPatterns.sort((a, b) => b.length - a.length);

  const staffByName = new Map<string, StaffTagCandidate>();
  const staffByResource = new Map<string, StaffTagCandidate>();
  const mentionPatterns: string[] = ['<users\\/[a-zA-Z0-9._-]+>'];

  for (const staff of staffRoster) {
    staffByName.set(staff.displayName.toLowerCase(), staff);
    if (staff.chatUserResource) {
      staffByResource.set(staff.chatUserResource, staff);
    }
    mentionPatterns.push(`@${escapeReg(staff.displayName)}`);
  }
  mentionPatterns.push(
    '@[A-Za-zА-Яа-яЁёЎўҚқҒғҲҳ0-9._-]{2,}'
  );

  const combinedParts = [...orderPatterns, ...mentionPatterns];
  if (combinedParts.length === 0) {
    return [{ type: 'text', value: text }];
  }

  const regex = new RegExp(`(${combinedParts.join('|')})`, 'gi');
  const segments: ChatTextSegment[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({
        type: 'text',
        value: text.slice(lastIdx, match.index),
      });
    }

    const token = match[0];
    const upperNoHash = token.replace(/^#/, '').toUpperCase();
    const matchedOrder = orderMap.get(upperNoHash);

    if (matchedOrder) {
      segments.push({ type: 'order', value: token, order: matchedOrder });
    } else if (token.startsWith('<users/')) {
      const resource = token.slice(1, -1);
      const staff = staffByResource.get(resource);
      segments.push({
        type: 'mention',
        value: staff ? `@${staff.displayName}` : token,
        staff,
      });
    } else if (token.startsWith('@')) {
      const nameKey = token.slice(1).toLowerCase();
      const staff = staffByName.get(nameKey);
      segments.push({ type: 'mention', value: token, staff });
    } else {
      segments.push({ type: 'text', value: token });
    }

    lastIdx = match.index + token.length;
  }

  if (lastIdx < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIdx) });
  }

  return segments;
}
