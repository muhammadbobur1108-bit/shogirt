import { describe, expect, it } from 'vitest';
import { AppUser, Order } from '../types';
import { ChatMembership, ChatMessage, ChatSpace } from './workspaceApis';
import {
  buildOrderChannelName,
  buildOrderThreadKey,
  buildStaffTagRoster,
  findMatchedOrderForText,
  formatTaggedOrderMessage,
  groupChatMessagesIntoThreads,
  isOrderDiscussionSpace,
  tokenizeChatText,
} from './teamChatHelpers';

const sampleOrders: Order[] = [
  {
    id: 'ord-1',
    orderNumber: 'ORD-101',
    mosCode: 'MOS-539.7.1',
    modelCode: 'SM-OW-1111',
    brandName: 'Stark Cotton',
    customerName: 'Stark',
    customerPhone: '+998901234567',
    productType: 'T-Shirt',
    fabricType: 'Suprem',
    color: 'Black',
    colorCode: '#000',
    sizes: { M: 100, L: 100 },
    totalQuantity: 200,
    priority: 'shoshilinch',
    qtyOrder: 200,
    qtyCut: 200,
    qtyPotok: 180,
    qtyPackaging: 120,
    qtyDefect: 2,
    qtyRemaining: 80,
    createdAt: '2026-11-20',
    deadline: '2026-11-30',
    status: 'tikuv',
    productionLogs: [],
    projectOwnerName: 'Dilshod Karimov',
  },
  {
    id: 'ord-2',
    orderNumber: 'ORD-102',
    mosCode: 'MOS-540',
    modelCode: 'PK-202',
    brandName: 'Texnoavia',
    customerName: 'Texno',
    customerPhone: '+998909876543',
    productType: 'Polo',
    fabricType: 'Pike',
    color: 'Navy',
    colorCode: '#1E3A8A',
    sizes: { L: 50 },
    totalQuantity: 50,
    priority: 'normal',
    qtyOrder: 50,
    qtyCut: 50,
    qtyPotok: 50,
    qtyPackaging: 50,
    qtyDefect: 0,
    qtyRemaining: 0,
    createdAt: '2026-11-21',
    deadline: '2026-12-02',
    status: 'yakunlandi',
    productionLogs: [],
  },
];

const sampleUsers: AppUser[] = [
  {
    id: 'u-1',
    username: 'akmal',
    fullName: 'Akmal Tursunov',
    role: 'sewing_master',
    phone: '+998901112233',
    activeStatus: true,
    pin: '1111',
    department: 'Tikuv 1',
  },
  {
    id: 'u-2',
    username: 'madina',
    fullName: 'Madina Alieva',
    role: 'qc',
    phone: '+998904445566',
    activeStatus: true,
    pin: '2222',
    department: 'OTK',
  },
  {
    id: 'u-inactive',
    username: 'old',
    fullName: 'Inactive Worker',
    role: 'operator',
    phone: '',
    activeStatus: false,
    pin: '0000',
  },
];

const sampleMemberships: ChatMembership[] = [
  {
    name: 'spaces/AAA/members/1',
    role: 'ROLE_MANAGER',
    member: {
      name: 'users/10001',
      displayName: 'Akmal Tursunov',
      type: 'HUMAN',
    },
  },
  {
    name: 'spaces/AAA/members/2',
    role: 'ROLE_MEMBER',
    member: {
      name: 'users/10002',
      displayName: 'Sardor QC',
      type: 'HUMAN',
    },
  },
  {
    name: 'spaces/AAA/members/bot',
    role: 'ROLE_MEMBER',
    member: {
      name: 'users/bot-1',
      displayName: 'TexBot',
      type: 'BOT',
    },
  },
];

describe('teamChatHelpers', () => {
  it('merges Google Chat memberships with active ERP staff roster and skips bots/inactive', () => {
    const roster = buildStaffTagRoster(sampleMemberships, sampleUsers, sampleOrders);
    const names = roster.map((r) => r.displayName);
    expect(names).toContain('Akmal Tursunov');
    expect(names).toContain('Sardor QC');
    expect(names).toContain('Madina Alieva');
    expect(names).toContain('Dilshod Karimov');
    expect(names).not.toContain('TexBot');
    expect(names).not.toContain('Inactive Worker');

    const akmal = roster.find((r) => r.displayName === 'Akmal Tursunov');
    expect(akmal?.source).toBe('both');
    expect(akmal?.chatUserResource).toBe('users/10001');
    expect(akmal?.roleLabel).toBe('sewing_master');
  });

  it('detects order-specific discussion channels and generates thread keys', () => {
    const orderSpace: ChatSpace = {
      name: 'spaces/AAA',
      displayName: buildOrderChannelName(sampleOrders[0]),
    };
    const generalSpace: ChatSpace = {
      name: 'spaces/BBB',
      displayName: 'Factory Announcements',
    };

    expect(isOrderDiscussionSpace(orderSpace, sampleOrders)).toBe(true);
    expect(isOrderDiscussionSpace(generalSpace, sampleOrders)).toBe(false);
    expect(buildOrderThreadKey(sampleOrders[0])).toBe('tex-order-mos-539-7-1');
  });

  it('prefers longest matching order code so MOS-539.7.1 matches accurately', () => {
    const matched = findMatchedOrderForText(
      'Check collar seams on [#MOS-539.7.1 · SM-OW-1111]',
      sampleOrders
    );
    expect(matched?.id).toBe('ord-1');
  });

  it('groups messages into chronological threads sorted by latest activity', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/AAA/messages/m1',
        text: 'General shift meeting at 09:00',
        createTime: '2026-11-25T08:00:00Z',
        thread: { name: 'spaces/AAA/threads/t1' },
      },
      {
        name: 'spaces/AAA/messages/m2',
        text: '[#MOS-539.7.1] @Akmal Tursunov please check line 2 output',
        createTime: '2026-11-25T08:15:00Z',
        thread: { name: 'spaces/AAA/threads/t2' },
      },
      {
        name: 'spaces/AAA/messages/m3',
        text: '@Madina Alieva OTK inspection completed for 120 pcs',
        createTime: '2026-11-25T09:10:00Z',
        thread: { name: 'spaces/AAA/threads/t2' },
      },
    ];

    const roster = buildStaffTagRoster(sampleMemberships, sampleUsers);
    const threads = groupChatMessagesIntoThreads(messages, sampleOrders, roster);

    expect(threads).toHaveLength(2);
    expect(threads[0].threadName).toBe('spaces/AAA/threads/t2');
    expect(threads[0].rootMessage.name).toBe('spaces/AAA/messages/m2');
    expect(threads[0].replies).toHaveLength(1);
    expect(threads[0].matchedOrder?.id).toBe('ord-1');
    expect(threads[0].extractedMentions).toContain('Akmal Tursunov');
    expect(threads[0].extractedMentions).toContain('Madina Alieva');
    expect(threads[1].threadName).toBe('spaces/AAA/threads/t1');
  });

  it('formats tagged manager messages and tokenizes order IDs + staff mentions safely', () => {
    const roster = buildStaffTagRoster(sampleMemberships, sampleUsers);
    const akmal = roster.find((r) => r.displayName === 'Akmal Tursunov')!;

    const msg = formatTaggedOrderMessage({
      order: sampleOrders[0],
      taggedStaff: [akmal],
      body: 'Urgent sleeve stitching update needed.',
      senderName: 'Factory Manager',
      useNativeChatMentions: false,
    });

    expect(msg).toContain('[#MOS-539.7.1 · SM-OW-1111 · 120/200]');
    expect(msg).toContain('@Akmal Tursunov (sewing_master)');
    expect(msg).toContain('Urgent sleeve stitching update needed.');

    const tokens = tokenizeChatText(msg, sampleOrders, roster);
    expect(tokens.some((t) => t.type === 'order' && t.order?.id === 'ord-1')).toBe(true);
    expect(
      tokens.some(
        (t) => t.type === 'mention' && t.staff?.displayName === 'Akmal Tursunov'
      )
    ).toBe(true);
  });
});
