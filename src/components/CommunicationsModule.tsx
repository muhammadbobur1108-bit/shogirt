import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { User } from 'firebase/auth';
import {
  MessageSquare,
  Bell,
  Send,
  Plus,
  Trash2,
  RefreshCw,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Clock,
  PackageCheck,
  Search,
  LogOut,
  CheckCheck,
  ShoppingBag,
  Sparkles,
  X,
  Radio,
  Users,
  AtSign,
  CornerDownRight,
  Hash,
  Layers,
} from 'lucide-react';
import { Language } from '../locales';
import { AppUser, Order, SystemNotification } from '../types';
import {
  PRIMARY_WORKSPACE_EMAIL,
  WORKSPACE_AUTHORIZED_DOMAINS_URL,
  WORKSPACE_OAUTH_CONSENT_URL,
  WorkspaceAuthErrorInfo,
  WorkspaceScopeMode,
  formatWorkspaceAuthError,
  getLastWorkspaceScopeMode,
  getPreferredWorkspaceEmail,
  initWorkspaceAuth,
  googleWorkspaceSignIn,
  getWorkspaceAccessToken,
  setPreferredWorkspaceEmail,
  workspaceSignOut,
} from '../lib/workspaceAuth';
import {
  WorkspaceApiError,
  CHAT_CONSOLE_CONFIG_URL,
  ChatSpace,
  ChatMessage,
  ChatMembership,
  listChatSpaces,
  createChatSpace,
  listChatMemberships,
  listChatMessages,
  sendChatMessage,
  deleteChatMessage,
  listErpChatSpaces,
  createErpChatSpace,
  listErpChatMessages,
  sendErpChatMessage,
  deleteErpChatMessage,
} from '../lib/workspaceApis';
import {
  StaffTagCandidate,
  TeamThread,
  buildOrderChannelName,
  buildOrderThreadKey,
  buildStaffTagRoster,
  extractOrderFromSpace,
  formatTaggedOrderMessage,
  getOrderCode,
  groupChatMessagesIntoThreads,
  isOrderDiscussionSpace,
  tokenizeChatText,
} from '../lib/teamChatHelpers';

interface CommunicationsModuleProps {
  lang: Language;
  orders: Order[];
  staffUsers?: AppUser[];
  notifications: SystemNotification[];
  onMarkAsRead: (id: string) => void;
  onMarkAllAsRead: () => void;
  onSelectOrder: (orderId: string) => void;
  currentUser: AppUser;
}

interface PendingConfirm {
  title: string;
  description: string;
  previewText?: string;
  confirmLabel: string;
  variant: 'primary' | 'danger';
  execute: (token: string) => Promise<void>;
}

interface OrderAlertItem {
  id: string;
  orderId: string;
  orderCode: string;
  modelCode: string;
  severity: 'ready' | 'defect' | 'urgent' | 'issue';
  title: string;
  detail: string;
  shareText: string;
}

export default function CommunicationsModule({
  lang,
  orders,
  staffUsers = [],
  notifications,
  onMarkAsRead,
  onMarkAllAsRead,
  onSelectOrder,
  currentUser,
}: CommunicationsModuleProps) {
  const tr = useCallback(
    (uz: string, ru: string, en: string) =>
      lang === 'uz' ? uz : lang === 'en' ? en : ru,
    [lang]
  );

  // OAuth & Google User State (in-memory access token via workspaceAuth)
  const [needsAuth, setNeedsAuth] = useState<boolean>(true);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [targetGoogleEmail, setTargetGoogleEmail] = useState<string>(() =>
    getPreferredWorkspaceEmail()
  );
  const [authError, setAuthError] = useState<WorkspaceAuthErrorInfo | null>(null);
  const [copiedDomain, setCopiedDomain] = useState<boolean>(false);
  const [chatTransport, setChatTransport] = useState<'google' | 'erp_local'>('google');

  // Google Chat Spaces, Memberships & Threaded Messages
  const [spaces, setSpaces] = useState<ChatSpace[]>([]);
  const [spaceSearch, setSpaceSearch] = useState<string>('');
  const [spaceFilter, setSpaceFilter] = useState<'all' | 'orders' | 'team'>('all');
  const [selectedSpace, setSelectedSpace] = useState<ChatSpace | null>(null);
  const [spaceMemberships, setSpaceMemberships] = useState<ChatMembership[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [spacesLoading, setSpacesLoading] = useState<boolean>(false);
  const [messagesLoading, setMessagesLoading] = useState<boolean>(false);
  const [chatError, setChatError] = useState<{
    message: string;
    isChatAppNotFound: boolean;
    isPermissionDenied: boolean;
  } | null>(null);

  // Real-time Team Chat polling (10s live interval) & thread UI state
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [streamMode, setStreamMode] = useState<'threads' | 'order_threads' | 'flat'>(
    'threads'
  );
  const [activeReplyThreadName, setActiveReplyThreadName] = useState<string | null>(
    null
  );
  const [replyDraft, setReplyDraft] = useState<string>('');
  const [replyTagIds, setReplyTagIds] = useState<string[]>([]);

  // Composer & Order / Staff Tagging State
  const [draftMessage, setDraftMessage] = useState<string>('');
  const [attachedOrderId, setAttachedOrderId] = useState<string>('');
  const [useDedicatedOrderThread, setUseDedicatedOrderThread] =
    useState<boolean>(true);
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);
  const [showStaffPicker, setShowStaffPicker] = useState<boolean>(false);
  const [staffSearch, setStaffSearch] = useState<string>('');
  const [customTagInput, setCustomTagInput] = useState<string>('');
  const [customStaffTags, setCustomStaffTags] = useState<StaffTagCandidate[]>([]);

  // Channel Creation State (Custom space or Order-specific discussion channel)
  const [createChannelMode, setCreateChannelMode] = useState<
    null | 'custom' | 'order'
  >(null);
  const [newSpaceName, setNewSpaceName] = useState<string>('');
  const [newChannelOrderId, setNewChannelOrderId] = useState<string>('');

  // Right Panel: Notifications & Order Alerts State
  const [notifViewMode, setNotifViewMode] = useState<'events' | 'alerts'>('events');
  const [onlyUnread, setOnlyUnread] = useState<boolean>(false);

  // Mandatory Confirmation Dialog & Status Banner
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const unsubscribe = initWorkspaceAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        setNeedsAuth(false);
      },
      () => {
        setAccessToken(null);
        setNeedsAuth(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const showNotice = useCallback((type: 'success' | 'error', text: string) => {
    setStatusBanner({ type, text });
    setTimeout(() => {
      setStatusBanner((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  const requireToken = useCallback(async (): Promise<string | null> => {
    const token = accessToken || (await getWorkspaceAccessToken());
    if (!token) {
      setNeedsAuth(true);
      return null;
    }
    return token;
  }, [accessToken]);

  const handleGoogleSignIn = async (
    overrideEmail?: string,
    scopeMode: WorkspaceScopeMode = 'all'
  ) => {
    const emailHint =
      (overrideEmail ?? targetGoogleEmail).trim() || PRIMARY_WORKSPACE_EMAIL;
    setTargetGoogleEmail(emailHint);
    setPreferredWorkspaceEmail(emailHint);
    setIsLoggingIn(true);
    setAuthError(null);
    setCopiedDomain(false);
    try {
      const res = await googleWorkspaceSignIn(emailHint, { scopeMode });
      setGoogleUser(res.user);
      setAccessToken(res.accessToken);
      setNeedsAuth(false);
      if (scopeMode === 'core' || getLastWorkspaceScopeMode() === 'core') {
        setChatTransport('erp_local');
      } else {
        setChatTransport('google');
      }
    } catch (err: any) {
      setAuthError(
        formatWorkspaceAuthError(err, emailHint, lang === 'uz' ? 'uz' : 'ru')
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleCopyUnauthorizedDomain = async (domainText: string) => {
    try {
      await navigator.clipboard.writeText(domainText);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSignOut = async () => {
    await workspaceSignOut();
    setGoogleUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setChatTransport('google');
    setSpaces([]);
    setSelectedSpace(null);
    setSpaceMemberships([]);
    setMessages([]);
    setLastSyncedAt(null);
  };

  const loadSpaces = useCallback(
    async (transportOverride?: 'google' | 'erp_local') => {
      const mode = transportOverride || chatTransport;
      setSpacesLoading(true);
      setChatError(null);
      try {
        if (mode === 'erp_local') {
          const list = await listErpChatSpaces();
          setSpaces(list);
          setSelectedSpace((prev) => {
            if (prev && list.some((s) => s.name === prev.name)) {
              return list.find((s) => s.name === prev.name) || prev;
            }
            return list[0] || null;
          });
          return;
        }

        const token = await requireToken();
        if (!token) return;
        const list = await listChatSpaces(token);
        setSpaces(list);
        setSelectedSpace((prev) => {
          if (prev && list.some((s) => s.name === prev.name)) {
            return list.find((s) => s.name === prev.name) || prev;
          }
          return list[0] || null;
        });
      } catch (err: any) {
        if (mode === 'google' && err instanceof WorkspaceApiError && err.isUnauthorized) {
          setAccessToken(null);
          setNeedsAuth(true);
          return;
        }
        const isDenied =
          err instanceof WorkspaceApiError ? err.isPermissionDenied : false;
        const isNotFound =
          err instanceof WorkspaceApiError ? err.isChatAppNotFound : false;

        // Automatic fallback to built-in ERP Team Chat when Google Chat API is unavailable for @gmail.com
        if (mode === 'google' && (isDenied || isNotFound)) {
          setChatTransport('erp_local');
          setChatError({
            message: err?.message || 'Google Chat API unavailable for personal account',
            isChatAppNotFound: isNotFound,
            isPermissionDenied: isDenied,
          });
          try {
            const erpList = await listErpChatSpaces();
            setSpaces(erpList);
            setSelectedSpace((prev) => {
              if (prev && erpList.some((s) => s.name === prev.name)) {
                return erpList.find((s) => s.name === prev.name) || prev;
              }
              return erpList[0] || null;
            });
          } catch {
            // keep chatError visible
          }
          return;
        }

        setChatError({
          message: err?.message || 'Google Chat API error',
          isChatAppNotFound: isNotFound,
          isPermissionDenied: isDenied,
        });
      } finally {
        setSpacesLoading(false);
      }
    },
    [chatTransport, requireToken]
  );

  const loadSpaceData = useCallback(
    async (
      spaceName: string,
      options?: { silent?: boolean; transport?: 'google' | 'erp_local' }
    ) => {
      const mode = options?.transport || chatTransport;
      if (!options?.silent) {
        setMessagesLoading(true);
      }
      try {
        if (mode === 'erp_local') {
          const msgList = await listErpChatMessages(spaceName);
          setMessages(msgList);
          setSpaceMemberships([]);
          setLastSyncedAt(
            new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          );
          return;
        }

        const token = await requireToken();
        if (!token) return;
        const [msgList, memberList] = await Promise.all([
          listChatMessages(token, spaceName, 100),
          listChatMemberships(token, spaceName).catch(() => [] as ChatMembership[]),
        ]);
        setMessages(msgList);
        setSpaceMemberships(memberList);
        setLastSyncedAt(
          new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } catch (err: any) {
        if (mode === 'google' && err instanceof WorkspaceApiError && err.isUnauthorized) {
          setAccessToken(null);
          setNeedsAuth(true);
          return;
        }
        const isDenied =
          err instanceof WorkspaceApiError ? err.isPermissionDenied : false;
        const isNotFound =
          err instanceof WorkspaceApiError ? err.isChatAppNotFound : false;
        if (mode === 'google' && (isDenied || isNotFound)) {
          setChatTransport('erp_local');
          void loadSpaces('erp_local');
          return;
        }
        if (!options?.silent) {
          setChatError({
            message: err?.message || 'Failed to load team messages',
            isChatAppNotFound: isNotFound,
            isPermissionDenied: isDenied,
          });
        }
      } finally {
        if (!options?.silent) {
          setMessagesLoading(false);
        }
      }
    },
    [chatTransport, requireToken, loadSpaces]
  );

  const isChatStreamActive =
    chatTransport === 'erp_local' || (Boolean(accessToken) && !needsAuth);

  useEffect(() => {
    if (isChatStreamActive) {
      void loadSpaces(chatTransport);
    }
  }, [isChatStreamActive, chatTransport, loadSpaces]);

  useEffect(() => {
    if (isChatStreamActive && selectedSpace) {
      setActiveReplyThreadName(null);
      setReplyDraft('');
      setReplyTagIds([]);
      const matchedChannelOrder = extractOrderFromSpace(selectedSpace, orders);
      if (matchedChannelOrder) {
        setAttachedOrderId(matchedChannelOrder.id);
      }
      void loadSpaceData(selectedSpace.name);
    }
  }, [isChatStreamActive, selectedSpace, loadSpaceData, orders]);

  // Real-time 10s Team Chat background sync while connected
  useEffect(() => {
    if (!autoRefresh || !isChatStreamActive || !selectedSpace) return;
    const timer = setInterval(() => {
      void loadSpaceData(selectedSpace.name, { silent: true });
    }, 10_000);
    return () => clearInterval(timer);
  }, [autoRefresh, isChatStreamActive, selectedSpace, loadSpaceData]);

  // Build unified staff tagging roster (Google Chat space members + ERP staff + custom tags)
  const staffRoster = useMemo<StaffTagCandidate[]>(() => {
    const base = buildStaffTagRoster(spaceMemberships, staffUsers, orders);
    if (customStaffTags.length === 0) return base;
    const existingNames = new Set(base.map((s) => s.displayName.toLowerCase()));
    const extras = customStaffTags.filter(
      (c) => !existingNames.has(c.displayName.toLowerCase())
    );
    return [...base, ...extras];
  }, [spaceMemberships, staffUsers, orders, customStaffTags]);

  const filteredStaffRoster = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return staffRoster;
    return staffRoster.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        s.roleLabel.toLowerCase().includes(q) ||
        (s.department || '').toLowerCase().includes(q)
    );
  }, [staffRoster, staffSearch]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === attachedOrderId) || null,
    [orders, attachedOrderId]
  );

  const selectedStaffList = useMemo(
    () => staffRoster.filter((s) => selectedStaffIds.includes(s.id)),
    [staffRoster, selectedStaffIds]
  );

  const activeChannelOrder = useMemo(
    () => (selectedSpace ? extractOrderFromSpace(selectedSpace, orders) : null),
    [selectedSpace, orders]
  );

  // Group Google Chat messages into threaded conversations
  const allThreads = useMemo<TeamThread[]>(
    () => groupChatMessagesIntoThreads(messages, orders, staffRoster),
    [messages, orders, staffRoster]
  );

  const orderThreads = useMemo(
    () =>
      allThreads.filter(
        (t) => Boolean(t.matchedOrder) || t.extractedOrderCodes.length > 0
      ),
    [allThreads]
  );

  const visibleThreads = useMemo(
    () => (streamMode === 'order_threads' ? orderThreads : allThreads),
    [streamMode, orderThreads, allThreads]
  );

  const { orderSpaceCount, teamSpaceCount, filteredSpaces } = useMemo(() => {
    let orderCnt = 0;
    let teamCnt = 0;
    for (const s of spaces) {
      if (isOrderDiscussionSpace(s, orders)) orderCnt++;
      else teamCnt++;
    }

    const q = spaceSearch.trim().toLowerCase();
    const list = spaces.filter((s) => {
      const isOrderSp = isOrderDiscussionSpace(s, orders);
      if (spaceFilter === 'orders' && !isOrderSp) return false;
      if (spaceFilter === 'team' && isOrderSp) return false;
      if (!q) return true;
      return (
        (s.displayName || '').toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        (s.spaceDetails?.description || '').toLowerCase().includes(q)
      );
    });

    return {
      orderSpaceCount: orderCnt,
      teamSpaceCount: teamCnt,
      filteredSpaces: list,
    };
  }, [spaces, orders, spaceSearch, spaceFilter]);

  const toggleStaffTag = (staffId: string) => {
    setSelectedStaffIds((prev) =>
      prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId]
    );
  };

  const toggleReplyStaffTag = (staffId: string) => {
    setReplyTagIds((prev) =>
      prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId]
    );
  };

  const handleAddCustomStaffTag = () => {
    const clean = customTagInput.trim().replace(/^@+/, '');
    if (!clean) return;
    const newId = `custom-${clean.toLowerCase().replace(/\s+/g, '-')}`;
    const existing = staffRoster.find(
      (s) => s.displayName.toLowerCase() === clean.toLowerCase()
    );
    if (existing) {
      if (!selectedStaffIds.includes(existing.id)) {
        setSelectedStaffIds((prev) => [...prev, existing.id]);
      }
      setCustomTagInput('');
      return;
    }
    const candidate: StaffTagCandidate = {
      id: newId,
      displayName: clean,
      roleLabel: 'staff',
      source: 'erp_staff',
    };
    setCustomStaffTags((prev) => [...prev, candidate]);
    setSelectedStaffIds((prev) => [...prev, newId]);
    setCustomTagInput('');
  };

  // Mandatory confirmation executor
  const executeConfirmedAction = async () => {
    if (!pendingConfirm) return;
    let token = '';
    if (chatTransport === 'google') {
      const activeToken = await requireToken();
      if (!activeToken) {
        setPendingConfirm(null);
        return;
      }
      token = activeToken;
    }
    setIsExecuting(true);
    try {
      await pendingConfirm.execute(token);
      setPendingConfirm(null);
    } catch (err: any) {
      if (chatTransport === 'google' && err instanceof WorkspaceApiError && err.isUnauthorized) {
        setAccessToken(null);
        setNeedsAuth(true);
        setPendingConfirm(null);
        return;
      }
      showNotice('error', err?.message || 'Team Chat request failed');
    } finally {
      setIsExecuting(false);
    }
  };

  const requestSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSpace) return;
    if (!draftMessage.trim() && !selectedOrder && selectedStaffList.length === 0) return;

    const spaceLabel = selectedSpace.displayName || selectedSpace.name;
    const bodyText =
      draftMessage.trim() ||
      (selectedOrder
        ? tr(
            `${getOrderCode(selectedOrder)} buyurtmasi bo‘yicha tekshiruv / holat yangilash so‘ralmoqda.`,
            `Запрос статуса и проверки по заказу ${getOrderCode(selectedOrder)}.`,
            `Status check / update requested on order ${getOrderCode(selectedOrder)}.`
          )
        : '');

    const formattedText =
      selectedOrder || selectedStaffList.length > 0
        ? formatTaggedOrderMessage({
            order: selectedOrder,
            taggedStaff: selectedStaffList,
            body: bodyText,
            senderName: currentUser.fullName || currentUser.username,
            useNativeChatMentions: true,
          })
        : bodyText;

    const threadKey =
      selectedOrder && useDedicatedOrderThread
        ? buildOrderThreadKey(selectedOrder)
        : undefined;

    setPendingConfirm({
      title: selectedOrder
        ? tr(
            `${getOrderCode(selectedOrder)} bo‘yicha xabar yuborish`,
            `Отправить обсуждение заказа ${getOrderCode(selectedOrder)}`,
            `Post Order Discussion (${getOrderCode(selectedOrder)})`
          )
        : tr(
            'Jamoa chatiga xabar yuborish',
            'Отправить сообщение в командный чат',
            'Post Message to Team Chat'
          ),
      description: tr(
        `"${spaceLabel}" xonasiga xabar yuborilsinmi?${
          threadKey ? ` (Buyurtma treydi: ${threadKey})` : ''
        }`,
        `Отправить сообщение в канал "${spaceLabel}"?${
          threadKey ? ` (Ветка заказа: ${threadKey})` : ''
        }`,
        `Send this message to "${spaceLabel}"?${
          threadKey ? ` (Order thread: ${threadKey})` : ''
        }`
      ),
      previewText: formattedText,
      confirmLabel: tr('Yuborishni tasdiqlash', 'Подтвердить отправку', 'Confirm & Send'),
      variant: 'primary',
      execute: async (token) => {
        if (chatTransport === 'erp_local') {
          await sendErpChatMessage(selectedSpace.name, formattedText, { threadKey });
        } else {
          await sendChatMessage(token, selectedSpace.name, formattedText, { threadKey });
        }
        setDraftMessage('');
        setSelectedStaffIds([]);
        setShowStaffPicker(false);
        await loadSpaceData(selectedSpace.name);
        showNotice(
          'success',
          tr(
            'Xabar jamoa chatiga yuborildi',
            'Сообщение отправлено в чат',
            'Message posted to chat'
          )
        );
      },
    });
  };

  const requestSendThreadReply = (e: React.FormEvent, thread: TeamThread) => {
    e.preventDefault();
    if (!selectedSpace) return;
    if (!replyDraft.trim() && replyTagIds.length === 0) return;

    const tagged = staffRoster.filter((s) => replyTagIds.includes(s.id));
    const formattedReply =
      tagged.length > 0 || thread.matchedOrder
        ? formatTaggedOrderMessage({
            order: thread.matchedOrder,
            taggedStaff: tagged,
            body:
              replyDraft.trim() ||
              tr(
                'Siz ushbu buyurtma treydida belgilandingiz.',
                'Вы отмечены в ветке этого заказа.',
                'Tagged you on this order thread.'
              ),
            useNativeChatMentions: true,
          })
        : replyDraft.trim();

    const spaceLabel = selectedSpace.displayName || selectedSpace.name;
    setPendingConfirm({
      title: tr(
        'Treydga javob yuborish',
        'Ответить в ветку команды',
        'Reply in Team Thread'
      ),
      description: tr(
        `"${spaceLabel}" xonasidagi treydga javob yuborilsinmi?`,
        `Отправить ответ в ветку пространства "${spaceLabel}"?`,
        `Post this reply to the thread in "${spaceLabel}"?`
      ),
      previewText: formattedReply,
      confirmLabel: tr('Javob yuborish', 'Отправить ответ', 'Confirm Reply'),
      variant: 'primary',
      execute: async (token) => {
        if (chatTransport === 'erp_local') {
          await sendErpChatMessage(selectedSpace.name, formattedReply, {
            threadName: thread.threadName,
          });
        } else {
          await sendChatMessage(token, selectedSpace.name, formattedReply, {
            threadName: thread.threadName,
          });
        }
        setReplyDraft('');
        setReplyTagIds([]);
        setActiveReplyThreadName(null);
        await loadSpaceData(selectedSpace.name);
        showNotice(
          'success',
          tr(
            'Treydga javob qo‘shildi',
            'Ответ добавлен в ветку',
            'Thread reply posted'
          )
        );
      },
    });
  };

  const requestCreateSpace = (e: React.FormEvent) => {
    e.preventDefault();
    let displayName = '';
    let description = '';

    if (createChannelMode === 'order') {
      const ord = orders.find((o) => o.id === newChannelOrderId);
      if (!ord) return;
      displayName = buildOrderChannelName(ord);
      description = `Tex ERP Order Channel · ${getOrderCode(ord)} · ${
        ord.modelCode || ord.productType
      } · Brand: ${ord.brandName} · Qty: ${ord.qtyOrder} · Deadline: ${
        ord.deadline || '-'
      }`;
    } else {
      if (!newSpaceName.trim()) return;
      displayName = newSpaceName.trim();
    }

    setPendingConfirm({
      title:
        createChannelMode === 'order'
          ? tr(
              'Buyurtma uchun muhokama kanali yaratish',
              'Создать канал обсуждения заказа',
              'Create Order Discussion Channel'
            )
          : tr(
              'Yangi chat xonasi yaratish',
              'Создать канал команды',
              'Create Team Chat Channel'
            ),
      description: tr(
        `"${displayName}" nomli yangi chat kanali yaratilsinmi?`,
        `Создать новое пространство "${displayName}"?`,
        `Create new channel "${displayName}"?`
      ),
      previewText: description || undefined,
      confirmLabel: tr('Yaratishni tasdiqlash', 'Подтвердить создание', 'Create Channel'),
      variant: 'primary',
      execute: async (token) => {
        const created =
          chatTransport === 'erp_local'
            ? await createErpChatSpace(displayName, description)
            : await createChatSpace(token, displayName, description);
        setNewSpaceName('');
        setNewChannelOrderId('');
        setCreateChannelMode(null);
        await loadSpaces(chatTransport);
        setSelectedSpace(created);
        showNotice(
          'success',
          tr(
            `"${displayName}" kanali yaratildi`,
            `Канал "${displayName}" создан`,
            `Channel "${displayName}" created`
          )
        );
      },
    });
  };

  const requestDeleteMessage = (msg: ChatMessage) => {
    setPendingConfirm({
      title: tr(
        'Chat xabarini o‘chirish',
        'Удалить сообщение из чата',
        'Delete Chat Message'
      ),
      description: tr(
        'Ushbu xabarni chatdan butunlay o‘chirishni tasdiqlaysizmi?',
        'Вы подтверждаете удаление этого сообщения из чата?',
        'Confirm deleting this message from chat?'
      ),
      previewText: msg.text || msg.formattedText || msg.name,
      confirmLabel: tr('O‘chirish', 'Удалить', 'Delete'),
      variant: 'danger',
      execute: async (token) => {
        if (chatTransport === 'erp_local') {
          await deleteErpChatMessage(msg.name);
        } else {
          await deleteChatMessage(token, msg.name);
        }
        if (selectedSpace) await loadSpaceData(selectedSpace.name);
        showNotice(
          'success',
          tr('Xabar o‘chirildi', 'Сообщение удалено', 'Message deleted')
        );
      },
    });
  };

  const requestShareNotificationToChat = (title: string, textToSend: string) => {
    if (!selectedSpace) {
      showNotice(
        'error',
        tr(
          'Avval chap tarafda chat kanalini tanlang.',
          'Сначала выберите канал слева.',
          'Select a chat channel on the left first.'
        )
      );
      return;
    }
    const spaceLabel = selectedSpace.displayName || selectedSpace.name;
    const formatted = `*${title}*\n${textToSend}\n— ${currentUser.fullName} (Tex ERP)`;

    setPendingConfirm({
      title: tr(
        'Bildirishnomani chatga ulashish',
        'Отправить уведомление в чат',
        'Share Alert to Team Chat'
      ),
      description: tr(
        `Ushbu buyurtma xabarnomasi "${spaceLabel}" kanaliga yuborilsinmi?`,
        `Отправить это уведомление по заказу в канал "${spaceLabel}"?`,
        `Send this order alert to "${spaceLabel}"?`
      ),
      previewText: formatted,
      confirmLabel: tr('Chatga yuborish', 'Отправить в чат', 'Send to Chat'),
      variant: 'primary',
      execute: async (token) => {
        if (chatTransport === 'erp_local') {
          await sendErpChatMessage(selectedSpace.name, formatted);
        } else {
          await sendChatMessage(token, selectedSpace.name, formatted);
        }
        await loadSpaceData(selectedSpace.name);
        showNotice(
          'success',
          tr(
            'Buyurtma xabari chatga yuborildi',
            'Уведомление отправлено в чат',
            'Alert shared to chat'
          )
        );
      },
    });
  };

  // Renders message text with interactive Order ID pills and highlighted @Staff tags (no raw HTML)
  const renderRichChatText = (rawText: string) => {
    const segments = tokenizeChatText(rawText, orders, staffRoster);
    if (segments.length === 0) return rawText;
    return segments.map((seg, idx) => {
      if (seg.type === 'order' && seg.order) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectOrder(seg.order!.id)}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.2 mx-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-200 font-mono font-bold text-[11px] cursor-pointer transition-colors"
            title={tr(
              'Buyurtmani ochish',
              'Открыть карточку заказа',
              'Open order details'
            )}
          >
            {seg.value}
          </button>
        );
      }
      if (seg.type === 'mention') {
        return (
          <span
            key={idx}
            className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-amber-500/20 border border-amber-400/35 text-amber-200 font-semibold text-[11px]"
            title={seg.staff ? `${seg.staff.displayName} (${seg.staff.roleLabel})` : undefined}
          >
            {seg.value}
          </span>
        );
      }
      return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
    });
  };

  // Derive real-time production & order alerts from live ERP orders
  const liveOrderAlerts = useMemo<OrderAlertItem[]>(() => {
    const alerts: OrderAlertItem[] = [];
    for (const o of orders) {
      const code = o.mosCode || o.orderNumber;
      const model = o.modelCode || o.productType || '';

      if (
        (o.qtyOrder > 0 && o.qtyPackaging >= o.qtyOrder) ||
        o.shipmentPlanStatus === 'tayyor'
      ) {
        alerts.push({
          id: `alert-ready-${o.id}`,
          orderId: o.id,
          orderCode: code,
          modelCode: model,
          severity: 'ready',
          title: tr(
            `${code} — Jo‘natishga tayyor`,
            `${code} — Готов к отгрузке`,
            `${code} — Ready for shipment`
          ),
          detail: tr(
            `Qadoqlash yakunlandi: ${o.qtyPackaging.toLocaleString()} / ${o.qtyOrder.toLocaleString()} dona`,
            `Упаковано: ${o.qtyPackaging.toLocaleString()} / ${o.qtyOrder.toLocaleString()} шт.`,
            `Packed: ${o.qtyPackaging.toLocaleString()} / ${o.qtyOrder.toLocaleString()} pcs`
          ),
          shareText: `${code} (${model}): ${tr(
            'Qadoqlash tayyor',
            'Готов к отгрузке',
            'Ready for shipment'
          )} — ${o.qtyPackaging}/${o.qtyOrder}`,
        });
      }

      const denom = Math.max(o.qtyPotok || 0, o.qtyOrder || 0);
      if (denom > 0 && o.qtyDefect > 0) {
        const defectPct = (o.qtyDefect / denom) * 100;
        if (defectPct > 3.5) {
          alerts.push({
            id: `alert-defect-${o.id}`,
            orderId: o.id,
            orderCode: code,
            modelCode: model,
            severity: 'defect',
            title: tr(
              `${code} — Brak normadan yuqori (${defectPct.toFixed(1)}%)`,
              `${code} — Брак выше нормы (${defectPct.toFixed(1)}%)`,
              `${code} — High defect rate (${defectPct.toFixed(1)}%)`
            ),
            detail: tr(
              `Brak: ${o.qtyDefect.toLocaleString()} dona (norma 3.5%)`,
              `Брак: ${o.qtyDefect.toLocaleString()} шт. (норма 3.5%)`,
              `Defects: ${o.qtyDefect.toLocaleString()} pcs (limit 3.5%)`
            ),
            shareText: `⚠️ ${code} (${model}): ${tr(
              'Brak darajasi',
              'Уровень брака',
              'Defect rate'
            )} ${defectPct.toFixed(1)}% (${o.qtyDefect} pcs)`,
          });
        }
      }

      if (o.priority === 'shoshilinch' && o.status !== 'yakunlandi') {
        alerts.push({
          id: `alert-urgent-${o.id}`,
          orderId: o.id,
          orderCode: code,
          modelCode: model,
          severity: 'urgent',
          title: tr(
            `${code} — Shoshilinch buyurtma`,
            `${code} — Срочный заказ`,
            `${code} — Urgent Order`
          ),
          detail: tr(
            `Muddat: ${o.deadline || '-'} · Jarayon: ${o.qtyPackaging}/${o.qtyOrder}`,
            `Срок: ${o.deadline || '-'} · Упаковано: ${o.qtyPackaging}/${o.qtyOrder}`,
            `Deadline: ${o.deadline || '-'} · Packed: ${o.qtyPackaging}/${o.qtyOrder}`
          ),
          shareText: `🔥 ${code} (${model}): ${tr(
            'Shoshilinch nazorat',
            'Срочный контроль',
            'Urgent follow-up'
          )}, ${tr('muddat', 'срок', 'deadline')}: ${o.deadline || '-'}`,
        });
      }

      const openIssues = (o.issues || []).filter((i) => i.status === 'open');
      for (const iss of openIssues) {
        alerts.push({
          id: `alert-issue-${iss.id}`,
          orderId: o.id,
          orderCode: code,
          modelCode: model,
          severity: 'issue',
          title: tr(
            `${code} — Ochiq muammo`,
            `${code} — Открытый вопрос`,
            `${code} — Open Issue`
          ),
          detail: `${iss.authorName}: ${iss.text}`,
          shareText: `📌 ${code}: ${iss.text} (${iss.authorName})`,
        });
      }
    }
    return alerts;
  }, [orders, tr]);

  const displayedNotifications = useMemo(() => {
    if (!onlyUnread) return notifications;
    return notifications.filter((n) => !n.read);
  }, [notifications, onlyUnread]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  return (
    <div className="space-y-4">
      {/* Top Communications Header */}
      <div className="bg-slate-900/85 border border-white/10 rounded-2xl p-4 sm:p-5 backdrop-blur-md shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg sm:text-xl font-black text-white tracking-tight">
              {tr(
                'Team Chat & Communications',
                'Team Chat — Командные каналы и заказы',
                'Team Chat & Communications'
              )}
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              Google Chat API
            </span>
            {!needsAuth && accessToken && lastSyncedAt && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                {tr('Yangilandi', 'Синхр.', 'Synced')}: {lastSyncedAt}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {tr(
              'Real vaqtdagi jamoa treydlari, buyurtma kanallari va xodimlarni buyurtma ID ga belgilash.',
              'Командные ветки в реальном времени, каналы по заказам и упоминания сотрудников на ID заказа.',
              'Real-time team threads, order-specific discussion channels, and direct staff tagging on order IDs.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!needsAuth && accessToken && googleUser ? (
            <>
              <div className="flex items-center gap-2 bg-slate-950/80 border border-emerald-500/30 rounded-xl px-3 py-1.5">
                {googleUser.photoURL ? (
                  <img
                    src={googleUser.photoURL}
                    alt={googleUser.displayName || 'Google User'}
                    className="w-6 h-6 rounded-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                )}
                <div className="leading-tight">
                  <div className="text-xs font-bold text-slate-100">
                    {googleUser.displayName || googleUser.email}
                  </div>
                  {googleUser.displayName && googleUser.email && (
                    <div className="text-[10px] text-slate-400 font-mono">
                      {googleUser.email}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setAutoRefresh((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                  autoRefresh
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-slate-800 border-white/10 text-slate-300 hover:bg-slate-700'
                }`}
                title={tr(
                  'Har 10 soniyada real vaqtda yangilash',
                  'Автообновление каждые 10 сек',
                  'Real-time polling every 10s'
                )}
              >
                <Radio className={`w-3.5 h-3.5 ${autoRefresh ? 'animate-pulse' : ''}`} />
                <span>
                  {autoRefresh
                    ? tr('Jonli: 10s', 'Live: 10с', 'Live: 10s')
                    : tr('Jonli: O‘chiq', 'Live: Выкл', 'Live: Off')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  void loadSpaces();
                  if (selectedSpace) void loadSpaceData(selectedSpace.name);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{tr('Yangilash', 'Обновить', 'Refresh')}</span>
              </button>

              {googleUser.email?.toLowerCase() !== PRIMARY_WORKSPACE_EMAIL && (
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn(PRIMARY_WORKSPACE_EMAIL)}
                  disabled={isLoggingIn}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 cursor-pointer disabled:opacity-50"
                >
                  <span>
                    {tr(
                      `${PRIMARY_WORKSPACE_EMAIL} ni ulash`,
                      `Подключить ${PRIMARY_WORKSPACE_EMAIL}`,
                      `Switch to ${PRIMARY_WORKSPACE_EMAIL}`
                    )}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{tr('Chiqish', 'Выйти', 'Sign Out')}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={isLoggingIn}
              className="gsi-material-button inline-flex items-center justify-center bg-white hover:bg-slate-50 active:bg-slate-100 text-[#1f1f1f] border border-[#747775] rounded-[4px] h-10 px-3 font-medium text-sm tracking-[0.25px] shadow-xs transition-all cursor-pointer disabled:opacity-60"
            >
              <div className="gsi-material-button-content-wrapper flex items-center gap-2.5">
                <div className="gsi-material-button-icon w-[18px] h-[18px] shrink-0">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block', width: '18px', height: '18px' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents font-sans font-medium">
                  {isLoggingIn
                    ? tr('Kirilmoqda...', 'Вход...', 'Signing in...')
                    : 'Sign in with Google'}
                </span>
              </div>
            </button>
          )}
        </div>
      </div>

      {statusBanner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center justify-between gap-3 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-950/75 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/75 border-rose-500/40 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Two-Column ERP Communications Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT (8 cols): GOOGLE CHAT TEAM CHANNELS & THREADS */}
        <div className="xl:col-span-8 space-y-4">
          {/* Chat App Prerequisite Banner */}
          <div className="bg-amber-950/35 border border-amber-500/30 rounded-2xl p-3.5 text-xs text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-bold text-amber-300 flex flex-wrap items-center gap-2">
                <span>
                  {chatTransport === 'erp_local'
                    ? tr(
                        'ERP Ichki Team Chat rejimi faol',
                        'Активен внутренний командный чат ERP',
                        'ERP Built-in Team Chat Mode Active'
                      )
                    : tr(
                        'Google Chat API ulanish talablari',
                        'Требования подключения Google Chat API',
                        'Google Chat API Requirements'
                      )}
                </span>
                {chatTransport === 'erp_local' && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[10px] font-mono">
                    {tr('Barqaror', 'Работает', 'Ready')}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-amber-200/80">
                {chatTransport === 'erp_local'
                  ? tr(
                      'Shaxsiy @gmail.com hisoblari Google Chat API ni qo‘llab-quvvatlamagani uchun jamoa va buyurtma muhokamalari ERP serverida saqlanmoqda (Google Sheets, Drive, Docs va Tasks esa Google orqali ishlayveradi).',
                      'Обычные аккаунты @gmail.com не поддерживают внешний Google Chat API, поэтому командные каналы и ветки по заказам работают на сервере ERP (при этом Sheets, Drive, Docs и Tasks работают через Google).',
                      'Consumer @gmail.com accounts do not support the external Google Chat REST API, so team & order threads run on the ERP server while Google Sheets/Drive/Docs/Tasks continue using Google.'
                    )
                  : tr(
                      'Google Chat API faqat Business/Enterprise Workspace hisoblarida ishlaydi. Shaxsiy @gmail.com uchun ERP ichki Team Chat avtomatik zaxira sifatida ishga tushadi.',
                      'Google Chat API работает только с корпоративными аккаунтами Google Workspace. Для @gmail.com автоматически включается внутренний чат ERP.',
                      'Google Chat API requires a Workspace Business/Enterprise account. For @gmail.com, ERP Team Chat activates automatically.'
                    )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {chatTransport === 'erp_local' && accessToken && !needsAuth && (
                <button
                  type="button"
                  onClick={() => {
                    setChatTransport('google');
                    void loadSpaces('google');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-bold whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{tr('Google Chat API sinash', 'Проверить Google Chat API', 'Try Google Chat API')}</span>
                </button>
              )}
              <a
                href={CHAT_CONSOLE_CONFIG_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Chat API Console</span>
              </a>
            </div>
          </div>

          {!isChatStreamActive ? (
            <div className="bg-slate-900/85 border border-white/10 rounded-2xl p-8 backdrop-blur-md text-center flex flex-col items-center">
              <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center mb-3">
                <MessageSquare className="w-6 h-6 text-cyan-300" />
              </div>
              <h2 className="text-base font-black text-white">
                {tr(
                  'Team Chatni ochish uchun Google hisobingizni ulang',
                  'Подключите Google для работы с Team Chat',
                  'Connect Google to access Team Chat'
                )}
              </h2>
              <p className="text-xs text-slate-300 mt-1.5 max-w-md leading-relaxed">
                {tr(
                  'Google Chat kanallari, jamoa treydlari va buyurtma muhokamalarini ko‘rish hamda xodimlarni belgilash uchun kiring.',
                  'Войдите в Google для просмотра веток команды, каналов по заказам и упоминания сотрудников.',
                  'Sign in to browse live team threads, order discussion channels, and tag staff members on order IDs.'
                )}
              </p>
              <div className="mt-4 w-full max-w-md space-y-2 text-left">
                <label className="block text-[11px] font-bold text-slate-300">
                  {tr(
                    'Google hisob (Email):',
                    'Аккаунт Google (Email):',
                    'Google Account (Email):'
                  )}
                </label>
                <input
                  type="email"
                  value={targetGoogleEmail}
                  onChange={(e) => setTargetGoogleEmail(e.target.value)}
                  placeholder={PRIMARY_WORKSPACE_EMAIL}
                  className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                />
                <p className="text-[11px] text-amber-200/85 leading-relaxed">
                  {tr(
                    'Agar 403 access_denied chiqsa, ushbu emailni Google Cloud Console da Test users ga qo‘shing: ',
                    'Если видите 403 access_denied, добавьте этот email в Test users в Google Cloud Console: ',
                    'If you see 403 access_denied, add this email under Test users in Google Cloud Console: '
                  )}
                  <a
                    href={WORKSPACE_OAUTH_CONSENT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cyan-300 underline font-bold"
                  >
                    Audience → Test users
                  </a>
                </p>
              </div>

              {authError && (
                <div className="mt-3 w-full max-w-md bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-xl px-3.5 py-3 text-xs text-left space-y-2.5">
                  <p className="leading-relaxed">{authError.message}</p>
                  {authError.isUnauthorizedDomain && authError.unauthorizedHost && (
                    <div className="bg-slate-950/80 border border-rose-500/30 rounded-lg p-2 flex items-center justify-between gap-2">
                      <code className="text-[11px] font-mono text-amber-300 truncate">
                        {authError.unauthorizedHost}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyUnauthorizedDomain(authError.unauthorizedHost!)}
                        className="px-2 py-1 rounded bg-cyan-600/30 hover:bg-cyan-600/50 text-cyan-200 text-[10px] font-bold cursor-pointer shrink-0"
                      >
                        {copiedDomain
                          ? tr('Nusxalandi', 'Скопировано', 'Copied')
                          : tr('Domenni nusxalash', 'Копировать домен', 'Copy domain')}
                      </button>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    {authError.isUnauthorizedDomain && (
                      <a
                        href={WORKSPACE_AUTHORIZED_DOMAINS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-emerald-300 underline font-bold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>
                          {tr(
                            'Firebase → Authorized Domains',
                            'Firebase → Authorized Domains',
                            'Firebase → Authorized Domains'
                          )}
                        </span>
                      </a>
                    )}
                    {authError.needsTestUserHint && (
                      <a
                        href={WORKSPACE_OAUTH_CONSENT_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-cyan-300 underline font-bold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Cloud Console → Test Users</span>
                      </a>
                    )}
                    {authError.isIpLoopback && typeof window !== 'undefined' && (
                      <a
                        href={window.location.href.replace('127.0.0.1', 'localhost')}
                        className="inline-flex items-center gap-1.5 text-amber-300 underline font-bold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>
                          {tr(
                            'localhost da ochish',
                            'Открыть на localhost',
                            'Open on localhost'
                          )}
                        </span>
                      </a>
                    )}
                    {authError.suggestCoreScopes && (
                      <button
                        type="button"
                        onClick={() => void handleGoogleSignIn(undefined, 'core')}
                        disabled={isLoggingIn}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/45 border border-emerald-400/40 text-emerald-200 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        <span>
                          {tr(
                            'Sheets / Drive / Docs / Tasks bilan kirish',
                            'Войти (Sheets / Drive / Docs / Tasks)',
                            'Sign in (Sheets / Drive / Docs / Tasks)'
                          )}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn(undefined, 'all')}
                  disabled={isLoggingIn}
                  className="gsi-material-button inline-flex items-center justify-center bg-white hover:bg-slate-50 text-[#1f1f1f] border border-[#747775] rounded-[4px] h-10 px-3 font-medium text-sm shadow-xs cursor-pointer disabled:opacity-60"
                >
                  <div className="gsi-material-button-content-wrapper flex items-center gap-2.5">
                    <div className="gsi-material-button-icon w-[18px] h-[18px] shrink-0">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block', width: '18px', height: '18px' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span className="gsi-material-button-contents font-sans font-medium">
                      {isLoggingIn
                        ? tr('Kirilmoqda...', 'Вход...', 'Signing in...')
                        : `Sign in with Google (${targetGoogleEmail.trim() || PRIMARY_WORKSPACE_EMAIL})`}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setChatTransport('erp_local')}
                  className="inline-flex items-center gap-2 px-4 h-10 rounded-[4px] bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer shadow-xs"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>
                    {tr(
                      'ERP Ichki Team Chat-ni ochish',
                      'Открыть внутренний Team Chat ERP',
                      'Open ERP Team Chat'
                    )}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {chatError && chatTransport === 'google' && (
                <div className="bg-rose-950/75 border border-rose-500/40 rounded-2xl p-4 text-xs text-rose-100 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-rose-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{chatError.message}</span>
                  </div>
                  {chatError.isPermissionDenied && (
                    <div className="pl-6 space-y-2 text-[11px] text-rose-200/90">
                      <p>
                        {tr(
                          'Google Chat API ruxsatni rad etdi (403 Permission denied). Buning sababi: shaxsiy @gmail.com hisoblari Google Chat API ni qo‘llab-quvvatlamaydi — Business/Enterprise Google Workspace hisobi kerak.',
                          'Google Chat API отклонил запрос (403 Permission denied). Обычные аккаунты @gmail.com не поддерживают внешний Google Chat API.',
                          'Google Chat API returned 403 Permission denied. Consumer @gmail.com accounts do not support external Google Chat REST API.'
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setChatTransport('erp_local')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
                        >
                          {tr(
                            'ERP Ichki Team Chat-ga o‘tish',
                            'Перейти во внутренний чат ERP',
                            'Switch to ERP Team Chat'
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleGoogleSignIn(undefined, 'all')}
                          disabled={isLoggingIn}
                          className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          {tr(
                            'Google orqali qayta ruxsat olish',
                            'Повторить вход и выдать права',
                            'Reconnect & Grant Permissions'
                          )}
                        </button>
                        <a
                          href={CHAT_CONSOLE_CONFIG_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 underline font-bold text-cyan-300"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Chat API Console</span>
                        </a>
                      </div>
                    </div>
                  )}
                  {chatError.isChatAppNotFound && (
                    <div className="pl-6 space-y-1.5 text-[11px] text-rose-200/90">
                      <p>
                        Google Chat app not found. To create a Chat app, you must turn on the Chat
                        API and configure the app in the Google Cloud console.
                      </p>
                      <a
                        href={CHAT_CONSOLE_CONFIG_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 underline font-bold text-cyan-300"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{CHAT_CONSOLE_CONFIG_URL}</span>
                      </a>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                {/* CHANNELS SIDEBAR (All Spaces + Order-Specific Discussion Channels) */}
                <div className="md:col-span-4 bg-slate-900/85 border border-white/10 rounded-2xl p-3.5 backdrop-blur-md space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-300">
                      {tr('Kanallar', 'Каналы', 'Channels')}
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCreateChannelMode((m) => (m === 'order' ? null : 'order'))
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-[10px] font-bold text-amber-200 cursor-pointer"
                        title={tr(
                          'Buyurtma kanali yaratish',
                          'Создать канал заказа',
                          'Create order channel'
                        )}
                      >
                        <Hash className="w-3 h-3" />
                        <span>{tr('Zakaz', 'Заказ', 'Order')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCreateChannelMode((m) => (m === 'custom' ? null : 'custom'))
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-[10px] font-bold text-cyan-200 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>{tr('Yangi', 'Новый', 'New')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Create Channel Form (Order Discussion Channel or Custom Space) */}
                  {createChannelMode === 'custom' && (
                    <form onSubmit={requestCreateSpace} className="flex gap-1.5">
                      <input
                        type="text"
                        value={newSpaceName}
                        onChange={(e) => setNewSpaceName(e.target.value)}
                        placeholder={tr(
                          'Jamoa kanali nomi...',
                          'Название канала...',
                          'Team channel name...'
                        )}
                        className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                      <button
                        type="submit"
                        className="px-2.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </form>
                  )}

                  {createChannelMode === 'order' && (
                    <form
                      onSubmit={requestCreateSpace}
                      className="bg-slate-950/90 border border-amber-400/30 rounded-xl p-2.5 space-y-2"
                    >
                      <div className="text-[10px] font-bold text-amber-300 uppercase">
                        {tr(
                          'Buyurtma muhokama kanalini ochish',
                          'Новый канал по заказу',
                          'New Order Discussion Channel'
                        )}
                      </div>
                      <select
                        value={newChannelOrderId}
                        onChange={(e) => setNewChannelOrderId(e.target.value)}
                        className="w-full bg-slate-900 border border-white/15 rounded-lg px-2 py-1.5 text-[11px] text-white focus:outline-none focus:border-amber-400"
                      >
                        <option value="">
                          {tr(
                            'Buyurtmani tanlang...',
                            'Выберите заказ...',
                            'Select order ID...'
                          )}
                        </option>
                        {orders.map((o) => (
                          <option key={o.id} value={o.id}>
                            {getOrderCode(o)} — {o.modelCode || o.productType} ({o.status})
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={!newChannelOrderId}
                        className="w-full py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer"
                      >
                        {tr(
                          'Buyurtma kanalini yaratish',
                          'Создать канал заказа',
                          'Create Order Channel'
                        )}
                      </button>
                    </form>
                  )}

                  {/* Channel Filter Tabs */}
                  <div className="grid grid-cols-3 gap-1 bg-slate-950 border border-white/10 rounded-xl p-1">
                    <button
                      type="button"
                      onClick={() => setSpaceFilter('all')}
                      className={`py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        spaceFilter === 'all'
                          ? 'bg-cyan-500/20 text-cyan-200'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tr('Barchasi', 'Все', 'All')} ({spaces.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpaceFilter('orders')}
                      className={`py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        spaceFilter === 'orders'
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tr('Zakazlar', 'Заказы', 'Orders')} ({orderSpaceCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpaceFilter('team')}
                      className={`py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        spaceFilter === 'team'
                          ? 'bg-indigo-500/20 text-indigo-200'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tr('Jamoa', 'Команда', 'Team')} ({teamSpaceCount})
                    </button>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={spaceSearch}
                      onChange={(e) => setSpaceSearch(e.target.value)}
                      placeholder={tr('Kanal qidirish...', 'Поиск канала...', 'Search channels...')}
                      className="w-full bg-slate-950 border border-white/15 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  <div className="space-y-1.5 max-h-[430px] overflow-y-auto pr-1">
                    {spacesLoading ? (
                      <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                        <span>{tr('Yuklanmoqda...', 'Загрузка...', 'Loading...')}</span>
                      </div>
                    ) : filteredSpaces.length === 0 ? (
                      <p className="text-xs text-slate-400 py-6 text-center">
                        {tr(
                          'Mos kanallar topilmadi.',
                          'Подходящие каналы не найдены.',
                          'No matching channels.'
                        )}
                      </p>
                    ) : (
                      filteredSpaces.map((sp) => {
                        const active = selectedSpace?.name === sp.name;
                        const matchedOrd = extractOrderFromSpace(sp, orders);
                        const isOrderCh = isOrderDiscussionSpace(sp, orders);

                        return (
                          <button
                            key={sp.name}
                            type="button"
                            onClick={() => setSelectedSpace(sp)}
                            className={`w-full text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                              active
                                ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-100'
                                : 'bg-slate-950/60 border-white/10 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-bold truncate flex items-center gap-1">
                                <Hash
                                  className={`w-3 h-3 shrink-0 ${
                                    isOrderCh ? 'text-amber-400' : 'text-cyan-400'
                                  }`}
                                />
                                <span className="truncate">
                                  {sp.displayName || sp.name}
                                </span>
                              </span>
                              {isOrderCh && (
                                <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-400/30 shrink-0">
                                  {matchedOrd ? getOrderCode(matchedOrd) : 'ORDER'}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                              {matchedOrd
                                ? `${matchedOrd.modelCode || matchedOrd.productType} · ${matchedOrd.qtyPackaging}/${matchedOrd.qtyOrder}`
                                : sp.spaceType || sp.type || 'SPACE'}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* TEAM CHAT THREADS & ORDER TAGGING STREAM */}
                <div className="md:col-span-8 bg-slate-900/85 border border-white/10 rounded-2xl p-3.5 backdrop-blur-md flex flex-col min-h-[580px]">
                  {/* Channel Header & Thread Mode Toggle */}
                  <div className="pb-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-black text-white truncate">
                          {selectedSpace
                            ? selectedSpace.displayName || selectedSpace.name
                            : tr(
                                'Kanal tanlanmagan',
                                'Канал не выбран',
                                'No channel selected'
                              )}
                        </h3>
                        {activeChannelOrder && (
                          <button
                            type="button"
                            onClick={() => onSelectOrder(activeChannelOrder.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 text-[10px] font-mono font-bold cursor-pointer"
                          >
                            <ShoppingBag className="w-3 h-3" />
                            <span>{getOrderCode(activeChannelOrder)}</span>
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-400 mt-0.5">
                        <span>
                          {allThreads.length}{' '}
                          {tr('treyd', 'веток', 'threads')} · {messages.length}{' '}
                          {tr('xabar', 'сообщ.', 'msgs')}
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-300">
                          <Users className="w-3 h-3 text-cyan-400" />
                          {staffRoster.length}{' '}
                          {tr('xodim', 'сотр.', 'staff')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <div className="flex items-center gap-0.5 bg-slate-950 border border-white/10 rounded-xl p-0.5">
                        <button
                          type="button"
                          onClick={() => setStreamMode('threads')}
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                            streamMode === 'threads'
                              ? 'bg-cyan-500/20 text-cyan-200'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {tr('Treydlar', 'Ветки', 'Threads')} ({allThreads.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setStreamMode('order_threads')}
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                            streamMode === 'order_threads'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {tr('Zakaz treydlari', 'По заказам', 'Order Threads')} (
                          {orderThreads.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setStreamMode('flat')}
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                            streamMode === 'flat'
                              ? 'bg-indigo-500/20 text-indigo-200'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {tr('Tasma', 'Лента', 'Flat')}
                        </button>
                      </div>

                      {selectedSpace && (
                        <button
                          type="button"
                          onClick={() => void loadSpaceData(selectedSpace.name)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          title={tr(
                            'Treydlarni yangilash',
                            'Обновить ветки',
                            'Refresh threads'
                          )}
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Threaded Message Feed */}
                  <div className="flex-1 overflow-y-auto space-y-3 py-3 max-h-[340px] pr-1">
                    {messagesLoading ? (
                      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                        <span>
                          {tr(
                            'Jamoa treydlari yuklanmoqda...',
                            'Загрузка веток команды...',
                            'Loading team threads...'
                          )}
                        </span>
                      </div>
                    ) : !selectedSpace ? (
                      <div className="py-12 text-center text-xs text-slate-400">
                        {tr(
                          'Treydlarni ko‘rish uchun chapdan kanal tanlang.',
                          'Выберите канал слева для просмотра веток.',
                          'Select a channel on the left to view threads.'
                        )}
                      </div>
                    ) : streamMode === 'flat' ? (
                      messages.length === 0 ? (
                        <div className="py-12 text-center text-xs text-slate-400">
                          {tr(
                            'Hozircha xabarlar yo‘q.',
                            'Сообщений пока нет.',
                            'No messages yet.'
                          )}
                        </div>
                      ) : (
                        messages.map((msg) => (
                          <div
                            key={msg.name}
                            className="bg-slate-950/75 border border-white/10 rounded-xl p-2.5 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="font-bold text-cyan-300">
                                  {msg.sender?.displayName ||
                                    msg.sender?.name ||
                                    'Team Member'}
                                </span>
                                {msg.createTime && (
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {new Date(msg.createTime).toLocaleString()}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-100 mt-1 whitespace-pre-wrap break-words leading-relaxed">
                                {renderRichChatText(msg.text || msg.formattedText || '')}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => requestDeleteMessage(msg)}
                              className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))
                      )
                    ) : visibleThreads.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-400">
                        {streamMode === 'order_threads'
                          ? tr(
                              'Bu kanalda buyurtmaga bog‘langan treydlar topilmadi. Pastdan buyurtma ID tanlab xabar yozing.',
                              'В этом канале пока нет веток по заказам. Выберите ID заказа ниже, чтобы начать обсуждение.',
                              'No order-linked threads in this channel yet. Pick an Order ID below to start one.'
                            )
                          : tr(
                              'Hozircha jamoa treydlari yo‘q.',
                              'Веток обсуждения пока нет.',
                              'No team threads yet.'
                            )}
                      </div>
                    ) : (
                      visibleThreads.map((thread) => {
                        const root = thread.rootMessage;
                        const isReplying =
                          activeReplyThreadName === thread.threadName;
                        const displayOrderCode = thread.matchedOrder
                          ? getOrderCode(thread.matchedOrder)
                          : thread.extractedOrderCodes[0];

                        return (
                          <div
                            key={thread.threadName}
                            className={`rounded-xl border p-3 space-y-2.5 ${
                              thread.matchedOrder
                                ? 'bg-slate-950/90 border-amber-500/25'
                                : 'bg-slate-950/75 border-white/10'
                            }`}
                          >
                            {/* Thread Context Header (Order ID link + @Mention badges + reply counter) */}
                            {(displayOrderCode ||
                              thread.extractedMentions.length > 0 ||
                              thread.replies.length > 0) && (
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-white/5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {displayOrderCode && (
                                    <button
                                      type="button"
                                      disabled={!thread.matchedOrder}
                                      onClick={() =>
                                        thread.matchedOrder &&
                                        onSelectOrder(thread.matchedOrder.id)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 font-mono font-bold text-[10px] cursor-pointer disabled:cursor-default"
                                    >
                                      <ShoppingBag className="w-3 h-3" />
                                      <span>{displayOrderCode}</span>
                                      {thread.matchedOrder?.modelCode && (
                                        <span className="text-amber-300/75 font-normal">
                                          · {thread.matchedOrder.modelCode}
                                        </span>
                                      )}
                                    </button>
                                  )}
                                  {thread.extractedMentions.slice(0, 4).map((mName) => (
                                    <span
                                      key={mName}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-200 text-[10px] font-semibold"
                                    >
                                      <AtSign className="w-2.5 h-2.5" />
                                      <span>{mName}</span>
                                    </span>
                                  ))}
                                </div>

                                <span className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                                  <Layers className="w-3 h-3 text-cyan-400" />
                                  {thread.replies.length}{' '}
                                  {tr('javob', 'ответов', 'replies')}
                                </span>
                              </div>
                            )}

                            {/* Root Message */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <span className="font-bold text-cyan-300">
                                    {root.sender?.displayName ||
                                      root.sender?.name ||
                                      'Team Member'}
                                  </span>
                                  {root.sender?.type === 'BOT' && (
                                    <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
                                      APP
                                    </span>
                                  )}
                                  {root.createTime && (
                                    <span className="font-mono text-[10px] text-slate-500">
                                      {new Date(root.createTime).toLocaleString()}
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-100 mt-1 whitespace-pre-wrap break-words leading-relaxed">
                                  {renderRichChatText(
                                    root.text || root.formattedText || ''
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveReplyThreadName(
                                      isReplying ? null : thread.threadName
                                    );
                                    setReplyDraft('');
                                    setReplyTagIds([]);
                                  }}
                                  className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                                    isReplying
                                      ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                                  }`}
                                >
                                  <CornerDownRight className="w-3 h-3" />
                                  <span>{tr('Javob', 'Ответить', 'Reply')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestDeleteMessage(root)}
                                  className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                  title={tr('O‘chirish', 'Удалить', 'Delete')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {/* Thread Replies */}
                            {thread.replies.length > 0 && (
                              <div className="ml-2 pl-3 border-l-2 border-cyan-500/30 space-y-2 pt-1">
                                {thread.replies.map((rep) => (
                                  <div
                                    key={rep.name}
                                    className="bg-slate-900/80 border border-white/5 rounded-lg p-2 flex items-start justify-between gap-2"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                        <span className="font-bold text-slate-200">
                                          {rep.sender?.displayName ||
                                            rep.sender?.name ||
                                            'Team Member'}
                                        </span>
                                        {rep.createTime && (
                                          <span className="font-mono text-slate-500">
                                            {new Date(rep.createTime).toLocaleTimeString()}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-slate-200 mt-0.5 whitespace-pre-wrap break-words">
                                        {renderRichChatText(
                                          rep.text || rep.formattedText || ''
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => requestDeleteMessage(rep)}
                                      className="p-1 rounded text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Inline Thread Reply Form with Staff Tagging */}
                            {isReplying && (
                              <form
                                onSubmit={(e) => requestSendThreadReply(e, thread)}
                                className="ml-2 pl-3 border-l-2 border-amber-400/50 pt-1.5 space-y-2"
                              >
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="text-[10px] font-bold text-slate-400 mr-1">
                                    {tr('@Belgilash:', '@Отметить:', '@Tag Staff:')}
                                  </span>
                                  {staffRoster.slice(0, 8).map((staff) => {
                                    const active = replyTagIds.includes(staff.id);
                                    return (
                                      <button
                                        key={staff.id}
                                        type="button"
                                        onClick={() => toggleReplyStaffTag(staff.id)}
                                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer ${
                                          active
                                            ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                                            : 'bg-slate-900 border-white/10 text-slate-300 hover:border-cyan-400/40'
                                        }`}
                                      >
                                        @{staff.displayName}
                                      </button>
                                    );
                                  })}
                                </div>
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    value={replyDraft}
                                    onChange={(e) => setReplyDraft(e.target.value)}
                                    placeholder={tr(
                                      'Treydga javob yozing...',
                                      'Напишите ответ в ветку...',
                                      'Write a reply in this thread...'
                                    )}
                                    className="flex-1 bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400"
                                  />
                                  <button
                                    type="submit"
                                    disabled={!replyDraft.trim() && replyTagIds.length === 0}
                                    className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    <Send className="w-3 h-3" />
                                    <span>{tr('Yuborish', 'Отправить', 'Reply')}</span>
                                  </button>
                                </div>
                              </form>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Manager Order-ID & Staff-Tagging Composer */}
                  <form
                    onSubmit={requestSendMessage}
                    className="pt-3 border-t border-white/10 space-y-2.5"
                  >
                    {/* Order ID Selector + Dedicated Order Thread Toggle */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5 flex-1 min-w-[210px]">
                        <ShoppingBag className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <select
                          value={attachedOrderId}
                          onChange={(e) => setAttachedOrderId(e.target.value)}
                          disabled={!selectedSpace || orders.length === 0}
                          className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-2.5 py-1.5 text-[11px] text-slate-200 focus:outline-none focus:border-amber-400 disabled:opacity-50"
                        >
                          <option value="">
                            {tr(
                              '+ Buyurtma ID ni biriktirish (ixtiyoriy)...',
                              '+ Привязать ID заказа (необязательно)...',
                              '+ Tag specific Order ID (optional)...'
                            )}
                          </option>
                          {orders.map((o) => (
                            <option key={o.id} value={o.id}>
                              {getOrderCode(o)} — {o.modelCode || o.productType} ({o.qtyPackaging}/
                              {o.qtyOrder}) [{o.status}]
                            </option>
                          ))}
                        </select>
                      </div>

                      {selectedOrder && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded-xl px-2.5 py-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={useDedicatedOrderThread}
                            onChange={(e) => setUseDedicatedOrderThread(e.target.checked)}
                            className="rounded border-amber-500/50 bg-slate-950 text-amber-500"
                          />
                          <span>
                            {tr(
                              'Buyurtma treydiga guruhlash',
                              'В ветку заказа',
                              'Group in Order Thread'
                            )}
                          </span>
                        </label>
                      )}

                      <button
                        type="button"
                        disabled={!selectedSpace}
                        onClick={() => setShowStaffPicker((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer disabled:opacity-50 ${
                          selectedStaffIds.length > 0 || showStaffPicker
                            ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-200'
                            : 'bg-slate-950 border-white/15 text-slate-300 hover:border-cyan-400/40'
                        }`}
                      >
                        <AtSign className="w-3.5 h-3.5" />
                        <span>
                          {tr('Xodim belgilash', 'Отметить сотрудника', 'Tag Staff')}
                          {selectedStaffIds.length > 0
                            ? ` (${selectedStaffIds.length})`
                            : ''}
                        </span>
                      </button>
                    </div>

                    {/* Staff Roster Tagging Drawer */}
                    {showStaffPicker && (
                      <div className="bg-slate-950/90 border border-cyan-500/30 rounded-xl p-2.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="relative flex-1 min-w-[160px]">
                            <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-2" />
                            <input
                              type="text"
                              value={staffSearch}
                              onChange={(e) => setStaffSearch(e.target.value)}
                              placeholder={tr(
                                'Xodim ismi yoki lavozimi...',
                                'Имя сотрудника или роль...',
                                'Search staff name or role...'
                              )}
                              className="w-full bg-slate-900 border border-white/10 rounded-lg pl-7 pr-2.5 py-1 text-[11px] text-white focus:outline-none focus:border-cyan-400"
                            />
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={customTagInput}
                              onChange={(e) => setCustomTagInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleAddCustomStaffTag();
                                }
                              }}
                              placeholder={tr(
                                '+ Qo‘lda @ism...',
                                '+ Добавить @имя...',
                                '+ Custom @name...'
                              )}
                              className="w-32 bg-slate-900 border border-white/10 rounded-lg px-2 py-1 text-[11px] text-white focus:outline-none focus:border-cyan-400"
                            />
                            <button
                              type="button"
                              onClick={handleAddCustomStaffTag}
                              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-cyan-300 cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                          {filteredStaffRoster.map((staff) => {
                            const selected = selectedStaffIds.includes(staff.id);
                            return (
                              <button
                                key={staff.id}
                                type="button"
                                onClick={() => toggleStaffTag(staff.id)}
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                                  selected
                                    ? 'bg-amber-500/25 border-amber-400/50 text-amber-100 font-bold'
                                    : 'bg-slate-900 border-white/10 text-slate-300 hover:border-cyan-400/40'
                                }`}
                              >
                                <AtSign className="w-3 h-3 text-amber-300 shrink-0" />
                                <span>{staff.displayName}</span>
                                <span className="text-[9px] font-mono text-slate-400">
                                  ({staff.roleLabel})
                                </span>
                                {staff.chatUserResource && (
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                                    title="Google Chat Space Member"
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Active Tag Chips Preview (Selected Order + Tagged Staff) */}
                    {(selectedOrder || selectedStaffList.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {selectedOrder && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-200 font-mono font-bold">
                            <span>#{getOrderCode(selectedOrder)}</span>
                            <span className="text-amber-300/75 font-normal">
                              ({selectedOrder.status} · {selectedOrder.qtyPackaging}/
                              {selectedOrder.qtyOrder})
                            </span>
                            <button
                              type="button"
                              onClick={() => setAttachedOrderId('')}
                              className="hover:text-white cursor-pointer ml-0.5"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </span>
                        )}
                        {selectedStaffList.map((st) => (
                          <span
                            key={st.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 font-semibold"
                          >
                            <span>@{st.displayName}</span>
                            <button
                              type="button"
                              onClick={() => toggleStaffTag(st.id)}
                              className="hover:text-white cursor-pointer"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex gap-2">
                      <input
                        type="text"
                        disabled={!selectedSpace}
                        value={draftMessage}
                        onChange={(e) => setDraftMessage(e.target.value)}
                        placeholder={
                          selectedSpace
                            ? selectedOrder
                              ? tr(
                                  `${getOrderCode(selectedOrder)} bo‘yicha xodimlar uchun ko‘rsatma yozing...`,
                                  `Напишите поручение команде по заказу ${getOrderCode(selectedOrder)}...`,
                                  `Write instructions or update for ${getOrderCode(selectedOrder)}...`
                                )
                              : tr(
                                  'Jamoaga xabar yozing...',
                                  'Напишите сообщение команде...',
                                  'Message the team...'
                                )
                            : tr(
                                'Avval kanal tanlang',
                                'Сначала выберите канал',
                                'Select a channel first'
                              )
                        }
                        className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                      />
                      <button
                        type="submit"
                        disabled={
                          !selectedSpace ||
                          (!draftMessage.trim() &&
                            !selectedOrder &&
                            selectedStaffList.length === 0)
                        }
                        className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{tr('Yuborish', 'Отправить', 'Send')}</span>
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </>
          )}
        </div>

        {/* RIGHT (4 cols): ORDER-RELATED NOTIFICATIONS & LIVE ALERTS */}
        <div className="xl:col-span-4 bg-slate-900/85 border border-white/10 rounded-2xl p-4 backdrop-blur-md shadow-xl flex flex-col min-h-[580px]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-300">
                <Bell className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-black text-white">
                  {tr(
                    'Buyurtma bildirishnomalari',
                    'Уведомления по заказам',
                    'Order Notifications'
                  )}
                </h2>
                <span className="text-[11px] font-mono text-slate-400">
                  {unreadCount} {tr('ta o‘qilmagan', 'непрочитанных', 'unread')} ·{' '}
                  {liveOrderAlerts.length} {tr('ta signal', 'сигналов', 'alerts')}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-slate-950 border border-white/10 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setNotifViewMode('events')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                  notifViewMode === 'events'
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tr('Voqealar', 'События', 'Events')} ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setNotifViewMode('alerts')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                  notifViewMode === 'alerts'
                    ? 'bg-amber-500/20 text-amber-200'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tr('Nazorat', 'Контроль', 'Alerts')} ({liveOrderAlerts.length})
              </button>
            </div>
          </div>

          {notifViewMode === 'events' ? (
            <>
              <div className="flex items-center justify-between py-2.5 border-b border-white/5 text-xs">
                <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyUnread}
                    onChange={(e) => setOnlyUnread(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-950 text-cyan-500"
                  />
                  <span>
                    {tr(
                      'Faqat o‘qilmaganlar',
                      'Только непрочитанные',
                      'Unread only'
                    )}
                  </span>
                </label>

                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllAsRead}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>
                      {tr('Barchasini o‘qish', 'Прочитать все', 'Mark all read')}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 pt-3 max-h-[470px] pr-1">
                {displayedNotifications.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    <Bell className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                    <p>
                      {tr(
                        'Hozircha buyurtma bildirishnomalari yo‘q.',
                        'Уведомлений по заказам пока нет.',
                        'No order notifications yet.'
                      )}
                    </p>
                  </div>
                ) : (
                  displayedNotifications.map((notif) => (
                    <div
                      key={notif.id}
                      className={`rounded-xl border p-3 transition-colors ${
                        notif.read
                          ? 'bg-slate-950/50 border-white/5 opacity-80'
                          : 'bg-slate-950/90 border-cyan-500/35'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {!notif.read && (
                              <span className="w-2 h-2 rounded-full bg-cyan-400 shrink-0" />
                            )}
                            <span className="text-xs font-bold text-white truncate">
                              {notif.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                            {notif.message}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-2">
                            <span className="text-[10px] font-mono text-slate-500 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {notif.createdAt}
                            </span>
                            {notif.orderId && (
                              <button
                                type="button"
                                onClick={() => {
                                  onMarkAsRead(notif.id);
                                  onSelectOrder(notif.orderId!);
                                }}
                                className="text-[10px] font-bold text-cyan-300 hover:underline cursor-pointer"
                              >
                                {tr('Buyurtmani ochish →', 'Открыть заказ →', 'Open Order →')}
                              </button>
                            )}
                            {!needsAuth && accessToken && (
                              <button
                                type="button"
                                onClick={() =>
                                  requestShareNotificationToChat(notif.title, notif.message)
                                }
                                className="text-[10px] font-bold text-emerald-300 hover:underline inline-flex items-center gap-1 cursor-pointer ml-auto"
                              >
                                <Send className="w-2.5 h-2.5" />
                                <span>{tr('Chatga yuborish', 'В чат', 'Share')}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 overflow-y-auto space-y-2 pt-3 max-h-[500px] pr-1">
              {liveOrderAlerts.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  <Sparkles className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                  <p>
                    {tr(
                      'Barcha buyurtmalar me’yorida — faol ogohlantirish yo‘q.',
                      'Все заказы в норме — активных предупреждений нет.',
                      'All orders look healthy — no active alerts.'
                    )}
                  </p>
                </div>
              ) : (
                liveOrderAlerts.map((al) => {
                  const badgeCls =
                    al.severity === 'ready'
                      ? 'border-emerald-500/35 bg-emerald-950/30 text-emerald-300'
                      : al.severity === 'defect'
                        ? 'border-rose-500/35 bg-rose-950/30 text-rose-300'
                        : al.severity === 'urgent'
                          ? 'border-amber-500/35 bg-amber-950/30 text-amber-300'
                          : 'border-cyan-500/35 bg-cyan-950/30 text-cyan-300';

                  return (
                    <div
                      key={al.id}
                      className={`rounded-xl border p-3 ${badgeCls}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-bold">
                            {al.severity === 'ready' ? (
                              <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span className="truncate">{al.title}</span>
                          </div>
                          <p className="text-[11px] text-slate-200/90 mt-1">{al.detail}</p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-white/10">
                        <button
                          type="button"
                          onClick={() => onSelectOrder(al.orderId)}
                          className="text-[10px] font-bold text-cyan-300 hover:underline cursor-pointer"
                        >
                          {tr('Zakaz kartasini ochish →', 'Открыть заказ →', 'Open Order →')}
                        </button>
                        {!needsAuth && accessToken && (
                          <button
                            type="button"
                            onClick={() =>
                              requestShareNotificationToChat(al.title, al.shareText)
                            }
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 hover:underline cursor-pointer"
                          >
                            <Send className="w-2.5 h-2.5" />
                            <span>
                              {tr(
                                'Jamoa chatiga yuborish',
                                'Отправить в Google Chat',
                                'Post to Chat'
                              )}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Mandatory Confirmation Dialog */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-slate-900 border border-white/15 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  pendingConfirm.variant === 'danger'
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                    : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-black text-white">{pendingConfirm.title}</h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  {pendingConfirm.description}
                </p>
              </div>
            </div>

            {pendingConfirm.previewText && (
              <div className="bg-slate-950 border border-white/10 rounded-xl p-3 text-[11px] font-mono text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
                {pendingConfirm.previewText}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isExecuting}
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {tr('Bekor qilish', 'Отмена', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={isExecuting}
                onClick={() => void executeConfirmedAction()}
                className={`px-4 py-2 rounded-xl text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  pendingConfirm.variant === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-cyan-600 hover:bg-cyan-500'
                }`}
              >
                {isExecuting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>{pendingConfirm.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
