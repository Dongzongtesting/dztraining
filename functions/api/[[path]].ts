interface Env {
  DB: {
    prepare(query: string): {
      bind(...values: unknown[]): any;
      all<T>(): Promise<{ results: T[] }>;
      first<T>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
    batch(statements: any[]): Promise<unknown>;
  };
  FILES: {
    put(
      key: string,
      value: ArrayBuffer,
      options?: { metadata?: Record<string, string> },
    ): Promise<void>;
    getWithMetadata<T>(
      key: string,
      type: 'arrayBuffer',
    ): Promise<{ value: ArrayBuffer | null; metadata: T | null }>;
    delete(key: string): Promise<void>;
  };
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  SESSION_SECRET?: string;
  REQUIRE_SESSION_SECRET?: string;
}

type PagesFunction<TEnv> = (context: {
  request: Request;
  env: TEnv;
  params: Record<string, string | string[]>;
}) => Response | Promise<Response>;

type CollectionName =
  | 'users'
  | 'records'
  | 'announcements'
  | 'policies'
  | 'departments'
  | 'logs'
  | 'notifications'
  | 'evaluationTemplates'
  | 'evaluationResponses';

const TABLES: Record<CollectionName, string> = {
  users: 'users',
  records: 'training_records',
  announcements: 'announcements',
  policies: 'policies',
  departments: 'departments',
  logs: 'audit_logs',
  notifications: 'notifications',
  evaluationTemplates: 'evaluation_templates',
  evaluationResponses: 'evaluation_responses',
};

type ItemResource =
  | 'users'
  | 'announcements'
  | 'evaluation-templates'
  | 'evaluation-responses';

const ITEM_RESOURCES: Record<ItemResource, CollectionName> = {
  users: 'users',
  announcements: 'announcements',
  'evaluation-templates': 'evaluationTemplates',
  'evaluation-responses': 'evaluationResponses',
};

type SessionPayload = {
  email: string;
  role: 'hr_admin' | 'hr_agent' | 'staff';
  exp: number;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

const cleanFileName = (name: string) =>
  name.normalize('NFKD').replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'attachment';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const toBase64Url = (input: string | ArrayBuffer) => {
  const bytes = typeof input === 'string' ? textEncoder.encode(input) : new Uint8Array(input);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const fromBase64Url = (input: string) => {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(normalized);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return textDecoder.decode(bytes);
};

async function getSessionSecret(env: Env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (env.REQUIRE_SESSION_SECRET === 'true') {
    throw new Error('SESSION_SECRET is required for secure production sessions');
  }
  const adminPasswordRow = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>();
  return adminPasswordRow?.value || 'dztraining-local-session-secret';
}

async function signSession(env: Env, payload: SessionPayload) {
  const body = toBase64Url(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(await getSessionSecret(env)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(body));
  return `${body}.${toBase64Url(signature)}`;
}

async function verifySession(env: Env, request: Request): Promise<SessionPayload | null> {
  try {
    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const [body, signature] = token.split('.');
    if (!body || !signature) return null;

    const payload = JSON.parse(fromBase64Url(body)) as SessionPayload;
    const expected = await signSession(env, payload);
    if (expected !== token) return null;
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

async function hasUsers(env: Env) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM users`).first<{ count: number }>();
  return Number(row?.count || 0) > 0;
}

function canWriteStateCollection(role: SessionPayload['role'], name: string) {
  const adminOnly = new Set(['users', 'records', 'announcements', 'departments', 'policies', 'pointRule', 'adminPassword', 'evaluationTemplates', 'evaluationResponses']);
  if (adminOnly.has(name)) return role === 'hr_admin';
  return role === 'hr_admin' || role === 'hr_agent' || role === 'staff';
}

function canWriteItemResource(session: SessionPayload, resource: ItemResource, item?: Record<string, unknown>) {
  if (resource === 'users' || resource === 'evaluation-templates') {
    return session.role === 'hr_admin';
  }
  if (resource === 'announcements') {
    return session.role === 'hr_admin' || session.role === 'hr_agent';
  }
  if (resource === 'evaluation-responses') {
    if (session.role === 'hr_admin' || session.role === 'hr_agent') return true;
    return String(item?.staffEmail || '').toLowerCase() === session.email.toLowerCase();
  }
  return false;
}

function unchangedOutsideStaffAnnouncementFields(existingItem: Record<string, unknown>, nextItem: Record<string, unknown>) {
  const ignored = new Set(['registeredStaff', 'assignedStaff', 'version']);
  const keys = new Set([...Object.keys(existingItem), ...Object.keys(nextItem)]);
  for (const key of keys) {
    if (ignored.has(key)) continue;
    if (JSON.stringify(existingItem[key]) !== JSON.stringify(nextItem[key])) return false;
  }
  return true;
}

function unchangedOtherStaffEntries(existingList: unknown, nextList: unknown, email: string) {
  const normalize = (value: unknown) => Array.isArray(value) ? value : [];
  const withoutCurrent = (value: unknown) => normalize(value)
    .filter((item) => String((item as { email?: unknown }).email || '').toLowerCase() !== email)
    .sort((a, b) => String((a as { email?: unknown }).email || '').localeCompare(String((b as { email?: unknown }).email || '')));
  return JSON.stringify(withoutCurrent(existingList)) === JSON.stringify(withoutCurrent(nextList));
}

function canStaffPatchAnnouncement(session: SessionPayload, existingItem: Record<string, unknown>, nextItem: Record<string, unknown>) {
  const email = session.email.toLowerCase();
  return unchangedOutsideStaffAnnouncementFields(existingItem, nextItem)
    && unchangedOtherStaffEntries(existingItem.registeredStaff, nextItem.registeredStaff, email)
    && unchangedOtherStaffEntries(existingItem.assignedStaff, nextItem.assignedStaff, email);
}

async function readCollection(env: Env, name: CollectionName) {
  const table = TABLES[name];
  const result = await env.DB.prepare(
    `SELECT payload, version FROM ${table} ORDER BY sort_order ASC, updated_at DESC`,
  ).all<{ payload: string; version: number }>();
  return result.results.map((row) => {
    const payload = JSON.parse(row.payload);
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return {
        ...payload,
        version: row.version,
      };
    }
    return payload;
  });
}

async function writeCollection(env: Env, name: CollectionName, items: unknown[]) {
  const table = TABLES[name];
  const statements = [env.DB.prepare(`DELETE FROM ${table}`)];

  items.forEach((item, index) => {
    const object = item as Record<string, unknown>;
    const id = String(object.id ?? object.name ?? `item-${index}`);
    const version = Number(object.version || 1);
    statements.push(
      env.DB.prepare(
        `INSERT INTO ${table} (id, payload, sort_order, updated_at, version)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)`,
      ).bind(id, JSON.stringify(item), index, version),
    );
  });

  await env.DB.batch(statements);
}

async function getState(env: Env) {
  const [
    users,
    records,
    announcements,
    policies,
    departments,
    logs,
    notifications,
    evaluationTemplates,
    evaluationResponses,
    evaluationTemplatesRow,
    evaluationResponsesRow,
    pointRuleRow,
    adminPasswordRow,
  ] = await Promise.all([
    readCollection(env, 'users'),
    readCollection(env, 'records'),
    readCollection(env, 'announcements'),
    readCollection(env, 'policies'),
    readCollection(env, 'departments'),
    readCollection(env, 'logs'),
    readCollection(env, 'notifications'),
    readCollection(env, 'evaluationTemplates').catch(() => []),
    readCollection(env, 'evaluationResponses').catch(() => []),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'evaluation_templates'`).first<{ value: string }>(),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'evaluation_responses'`).first<{ value: string }>(),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'point_rule'`).first<{ value: string }>(),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>(),
  ]);

  const legacyEvaluationTemplates = evaluationTemplatesRow ? JSON.parse(evaluationTemplatesRow.value) : [];
  const legacyEvaluationResponses = evaluationResponsesRow ? JSON.parse(evaluationResponsesRow.value) : [];
  const mergeById = (legacyItems: unknown[], rowItems: unknown[]) => {
    const merged = new Map<string, unknown>();
    legacyItems.forEach((item, index) => {
      const object = item as { id?: unknown };
      merged.set(String(object.id || `legacy-${index}`), item);
    });
    rowItems.forEach((item, index) => {
      const object = item as { id?: unknown };
      merged.set(String(object.id || `row-${index}`), item);
    });
    return Array.from(merged.values());
  };

  return {
    initialized: users.length > 0,
    users,
    records,
    announcements,
    policies,
    departments,
    logs,
    notifications,
    evaluationTemplates: mergeById(legacyEvaluationTemplates, evaluationTemplates),
    evaluationResponses: mergeById(legacyEvaluationResponses, evaluationResponses),
    pointRule: pointRuleRow ? JSON.parse(pointRuleRow.value) : null,
    adminPassword: adminPasswordRow?.value ?? null,
  };
}

async function requireSession(env: Env, request: Request) {
  if (!await hasUsers(env)) return null;
  return verifySession(env, request);
}

async function handleBackup(request: Request, env: Env) {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed' }, 405);
  }
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized backup export' }, 401);
  if (session.role !== 'hr_admin') return json({ error: 'Only HR Admin can export backup data' }, 403);

  return json({
    backupVersion: '1.0',
    exportedAt: new Date().toISOString(),
    ...await getState(env),
  });
}

async function handleRecords(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized record write' }, 401);

  const id = path[1] ? decodeURIComponent(path[1]) : '';
  if (request.method === 'POST' && !id) {
    const record = await request.json() as Record<string, unknown>;
    if (!record.id || !record.staffEmail) return json({ error: 'Record id and staffEmail are required' }, 400);
    if (session.role === 'staff' && String(record.staffEmail).toLowerCase() !== session.email.toLowerCase()) {
      return json({ error: 'Staff can only create their own training records' }, 403);
    }

    const payload = { ...record, version: 1 };
    await env.DB.prepare(
      `INSERT INTO training_records (id, payload, sort_order, updated_at, version)
       VALUES (?, ?, 0, CURRENT_TIMESTAMP, 1)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = CURRENT_TIMESTAMP, version = training_records.version + 1`,
    ).bind(String(record.id), JSON.stringify(payload)).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM training_records WHERE id = ?`).bind(String(record.id)).first() as { payload: string; version: number } | null;
    return json({ ok: true, record: { ...JSON.parse(saved?.payload || '{}'), version: saved?.version || 1 } }, 201);
  }

  if (!id) return json({ error: 'Missing record id' }, 400);

  const existing = await env.DB.prepare(`SELECT payload, version FROM training_records WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
  if (!existing) return json({ error: 'Training record not found' }, 404);
  const existingRecord = JSON.parse(existing.payload) as Record<string, unknown>;
  if (session.role === 'staff' && String(existingRecord.staffEmail || '').toLowerCase() !== session.email.toLowerCase()) {
    return json({ error: 'Staff can only update their own training records' }, 403);
  }

  if (request.method === 'PATCH') {
    const body = await request.json() as { patch?: Record<string, unknown>; expectedVersion?: number };
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Record was updated by another user. Please reload before saving.', currentVersion: existing.version }, 409);
    }
    const nextRecord = {
      ...existingRecord,
      ...(body.patch || {}),
      id,
      version: existing.version + 1,
      updatedAt: new Date().toISOString(),
    };
    await env.DB.prepare(
      `UPDATE training_records SET payload = ?, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ?`,
    ).bind(JSON.stringify(nextRecord), id).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM training_records WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
    return json({ ok: true, record: { ...JSON.parse(saved?.payload || '{}'), version: saved?.version || nextRecord.version } });
  }

  if (request.method === 'DELETE') {
    const body = await request.json().catch(() => ({})) as { expectedVersion?: number };
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Record was updated by another user. Please reload before deleting.', currentVersion: existing.version }, 409);
    }
    await env.DB.prepare(`DELETE FROM training_records WHERE id = ?`).bind(id).run();
    return json({ ok: true });
  }

  return json({ error: 'Method not allowed' }, 405);
}

async function handleItemResource(request: Request, env: Env, resource: ItemResource, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized item write' }, 401);

  const collectionName = ITEM_RESOURCES[resource];
  const table = TABLES[collectionName];
  const id = path[1] ? decodeURIComponent(path[1]) : '';

  if (request.method === 'POST' && !id) {
    const item = await request.json() as Record<string, unknown>;
    if (!item.id) return json({ error: 'Item id is required' }, 400);
    if (!canWriteItemResource(session, resource, item)) return json({ error: 'Forbidden for this account role' }, 403);

    const payload = { ...item, version: 1 };
    await env.DB.prepare(
      `INSERT INTO ${table} (id, payload, sort_order, updated_at, version)
       VALUES (?, ?, 0, CURRENT_TIMESTAMP, 1)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = CURRENT_TIMESTAMP, version = ${table}.version + 1`,
    ).bind(String(item.id), JSON.stringify(payload)).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM ${table} WHERE id = ?`).bind(String(item.id)).first() as { payload: string; version: number } | null;
    return json({ ok: true, item: { ...JSON.parse(saved?.payload || '{}'), version: saved?.version || 1 } }, 201);
  }

  if (!id) return json({ error: 'Missing item id' }, 400);

  const existing = await env.DB.prepare(`SELECT payload, version FROM ${table} WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
  if (!existing) return json({ error: 'Item not found' }, 404);
  const existingItem = JSON.parse(existing.payload) as Record<string, unknown>;
  if (!(resource === 'announcements' && session.role === 'staff') && !canWriteItemResource(session, resource, existingItem)) {
    return json({ error: 'Forbidden for this account role' }, 403);
  }

  if (request.method === 'PATCH') {
    const body = await request.json() as { patch?: Record<string, unknown>; expectedVersion?: number };
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Item was updated by another user. Please reload before saving.', currentVersion: existing.version }, 409);
    }
    const nextItem = {
      ...existingItem,
      ...(body.patch || {}),
      id,
      version: existing.version + 1,
    };
    if (resource === 'announcements' && session.role === 'staff') {
      if (!canStaffPatchAnnouncement(session, existingItem, nextItem)) {
        return json({ error: 'Staff can only update their own announcement registration or mandatory response' }, 403);
      }
    } else if (!canWriteItemResource(session, resource, nextItem)) {
      return json({ error: 'Forbidden for this account role' }, 403);
    }
    await env.DB.prepare(
      `UPDATE ${table} SET payload = ?, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ?`,
    ).bind(JSON.stringify(nextItem), id).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM ${table} WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
    return json({ ok: true, item: { ...JSON.parse(saved?.payload || '{}'), version: saved?.version || nextItem.version } });
  }

  if (request.method === 'DELETE') {
    const body = await request.json().catch(() => ({})) as { expectedVersion?: number };
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Item was updated by another user. Please reload before deleting.', currentVersion: existing.version }, 409);
    }
    await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
    return json({ ok: true });
  }

  return json({ error: 'Method not allowed' }, 405);
}

async function handleAuth(request: Request, env: Env, path: string[]) {
  if (request.method !== 'POST' || path[1] !== 'login') {
    return json({ error: 'Method not allowed' }, 405);
  }

  let body: { email?: string; password?: string };
  try {
    body = JSON.parse(await request.text()) as { email?: string; password?: string };
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }
  const normalizedEmail = body.email?.trim().toLowerCase();
  const password = body.password || '';
  if (!normalizedEmail || !password) {
    return json({ error: 'Email and password are required' }, 400);
  }

  const users = await readCollection(env, 'users') as Array<{
    id: string;
    name: string;
    chineseName: string;
    email: string;
    role: 'hr_admin' | 'hr_agent' | 'staff';
    password?: string;
  }>;
  const user = users.find(item => item.email.toLowerCase() === normalizedEmail);
  if (!user) return json({ error: 'Invalid login credentials' }, 401);

  const adminPasswordRow = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>();
  const userPassword = user.password || 'staff123';
  const adminPassword = adminPasswordRow?.value;
  const passwordMatches = password === userPassword || (
    (user.role === 'hr_admin' || user.role === 'hr_agent') && !!adminPassword && password === adminPassword
  );
  if (!passwordMatches) return json({ error: 'Invalid login credentials' }, 401);

  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  const token = await signSession(env, {
    email: user.email,
    role: user.role,
    exp: expiresAt,
  });

  return json({ ok: true, user, token, expiresAt });
}

async function handleState(request: Request, env: Env, path: string[]) {
  if (request.method === 'GET' && path.length === 1) {
    if (await hasUsers(env)) {
      const session = await verifySession(env, request);
      if (!session) return json({ error: 'Unauthorized state read' }, 401);
    }
    return json(await getState(env));
  }

  const name = path[1];
  if (request.method !== 'PUT' || !name) {
    return json({ error: 'Method not allowed' }, 405);
  }

  const body = await request.json() as unknown;
  const initialized = await hasUsers(env);
  const session = initialized ? await verifySession(env, request) : null;
  if (initialized && !session) {
    return json({ error: 'Unauthorized state write' }, 401);
  }
  if (initialized && session && !canWriteStateCollection(session.role, name)) {
    return json({ error: 'Forbidden for this account role' }, 403);
  }

  if (name === 'pointRule' || name === 'adminPassword' || name === 'evaluationTemplates' || name === 'evaluationResponses') {
    const key =
      name === 'pointRule' ? 'point_rule' :
      name === 'adminPassword' ? 'admin_password' :
      name === 'evaluationTemplates' ? 'evaluation_templates' :
      'evaluation_responses';
    const value = name === 'adminPassword' ? String(body) : JSON.stringify(body);
    await env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).bind(key, value).run();
    return json({ ok: true });
  }

  if (!(name in TABLES) || !Array.isArray(body)) {
    return json({ error: 'Invalid collection payload' }, 400);
  }

  await writeCollection(env, name as CollectionName, body);
  return json({ ok: true });
}

async function handleFiles(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized file access' }, 401);

  if (request.method === 'POST' && path.length === 1) {
    const contentType = request.headers.get('content-type') || 'application/octet-stream';
    const originalName = request.headers.get('x-file-name') || 'attachment';
    const body = await request.arrayBuffer();

    if (!body.byteLength) return json({ error: 'Empty file' }, 400);
    if (body.byteLength > 8 * 1024 * 1024) return json({ error: 'File exceeds 8 MB' }, 413);

    const key = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${cleanFileName(originalName)}`;
    await env.FILES.put(key, body, { metadata: { contentType, originalName } });

    return json({
      key,
      url: `/api/files/${key.split('/').map(encodeURIComponent).join('/')}`,
      name: originalName,
      size: body.byteLength,
      contentType,
    }, 201);
  }

  const key = path.slice(1).map(decodeURIComponent).join('/');
  if (!key) return json({ error: 'Missing file key' }, 400);

  if (request.method === 'GET') {
    const object = await env.FILES.getWithMetadata<{
      contentType?: string;
      originalName?: string;
    }>(key, 'arrayBuffer');
    if (!object.value) return json({ error: 'File not found' }, 404);

    const headers = new Headers({
      'content-type': object.metadata?.contentType || 'application/octet-stream',
    });
    headers.set('etag', `"${key}"`);
    headers.set('cache-control', 'private, max-age=3600');
    headers.set(
      'content-disposition',
      `inline; filename="${cleanFileName(object.metadata?.originalName || 'attachment')}"`,
    );
    return new Response(object.value, { headers });
  }

  if (request.method === 'DELETE') {
    if (session.role !== 'hr_admin') return json({ error: 'Only HR Admin can delete uploaded files' }, 403);
    await env.FILES.delete(key);
    return json({ ok: true });
  }

  return json({ error: 'Method not allowed' }, 405);
}

async function handleEmail(request: Request, env: Env, path: string[]) {
  if (request.method !== 'POST' || path[1] !== 'mandatory-announcement') {
    return json({ error: 'Method not allowed' }, 405);
  }
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized email request' }, 401);
  if (session.role === 'staff') return json({ error: 'Only HR can send mandatory announcement emails' }, 403);

  const body = await request.json() as {
    subject?: string;
    title?: string;
    date?: string;
    time?: string;
    venue?: string;
    deadline?: string;
    recipients?: Array<{ email?: string; name?: string; chineseName?: string }>;
  };

  const recipients = (body.recipients || [])
    .map((recipient) => ({
      email: recipient.email?.trim(),
      name: recipient.chineseName || recipient.name || recipient.email || 'Staff',
    }))
    .filter((recipient): recipient is { email: string; name: string } => !!recipient.email);

  if (recipients.length === 0) {
    return json({ ok: true, sent: 0, skipped: 0 });
  }

  if (!env.RESEND_API_KEY) {
    console.warn('RESEND_API_KEY is not configured; mandatory announcement emails were skipped.');
    return json({
      ok: true,
      sent: 0,
      skipped: recipients.length,
      reason: 'RESEND_API_KEY is not configured',
    });
  }

  const from = env.MAIL_FROM || 'Dong Zong Training System <onboarding@resend.dev>';
  const title = body.title || body.subject || 'Mandatory Training Assigned';
  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.55;color:#0f172a">
      <h2 style="margin:0 0 12px">Mandatory Training Assigned</h2>
      <p>HR has assigned you to a mandatory training course. Please sign in to Dong Zong TMS to accept or reject with a reason.</p>
      <table style="border-collapse:collapse;margin-top:12px">
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Course</td><td>${title}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Date / Time</td><td>${body.date || 'N/A'} ${body.time ? `(${body.time})` : ''}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Venue</td><td>${body.venue || 'N/A'}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Deadline</td><td>${body.deadline || 'N/A'}</td></tr>
      </table>
      <p style="margin-top:16px"><a href="https://dztraining.pages.dev" style="color:#2563eb;font-weight:700">Open Dong Zong TMS</a></p>
    </div>
  `;
  const text = [
    'Mandatory Training Assigned',
    '',
    'HR has assigned you to a mandatory training course. Please sign in to Dong Zong TMS to accept or reject with a reason.',
    '',
    `Course: ${title}`,
    `Date / Time: ${body.date || 'N/A'} ${body.time ? `(${body.time})` : ''}`,
    `Venue: ${body.venue || 'N/A'}`,
    `Deadline: ${body.deadline || 'N/A'}`,
    '',
    'Open Dong Zong TMS: https://dztraining.pages.dev',
  ].join('\n');

  const resendResponse = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(
      recipients.map((recipient) => ({
        from,
        to: [recipient.email],
        subject: body.subject || `Mandatory training assigned: ${title}`,
        html,
        text,
      })),
    ),
  });

  if (!resendResponse.ok) {
    const detail = await resendResponse.text();
    return json({ error: `Email provider rejected request: ${detail}` }, 502);
  }

  return json({ ok: true, sent: recipients.length, skipped: 0 });
}

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  try {
    const rawPath = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '');
    const path = rawPath.split('/').filter(Boolean);

    if (path[0] === 'health') {
      return json({ ok: true, service: 'dz-training-api' });
    }
    if (path[0] === 'state') {
      return handleState(request, env, path);
    }
    if (path[0] === 'auth') {
      return handleAuth(request, env, path);
    }
    if (path[0] === 'records') {
      return handleRecords(request, env, path);
    }
    if (path[0] === 'users' || path[0] === 'announcements' || path[0] === 'evaluation-templates' || path[0] === 'evaluation-responses') {
      return handleItemResource(request, env, path[0], path);
    }
    if (path[0] === 'backup') {
      return handleBackup(request, env);
    }
    if (path[0] === 'files') {
      return handleFiles(request, env, path);
    }
    if (path[0] === 'email') {
      return handleEmail(request, env, path);
    }

    return json({ error: 'Not found' }, 404);
  } catch (error) {
    console.error(error);
    return json(
      { error: error instanceof Error ? error.message : 'Unexpected server error' },
      500,
    );
  }
};
