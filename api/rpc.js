const crypto = require('node:crypto');

const COOKIE_NAME = 'engrdiv_session';
const SESSION_TTL_SEC = 60 * 60 * 12; // 12 hours

// =====================================================================
// Config & Signed Session Cookie Helpers
// =====================================================================

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) {
    throw new Error(
      'ยังไม่ได้ตั้งค่า SUPABASE_URL หรือ SUPABASE_SERVICE_ROLE_KEY ใน Vercel Environment Variables'
    );
  }
  return { url, key };
}

function getSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  // Fallback: derive a server-only secret from the Supabase key (never exposed to browser)
  const { key } = getSupabaseConfig();
  return crypto.createHmac('sha256', 'engrdiv-session-v1').update(key).digest('hex');
}

function signSession(user) {
  const payload = {
    user: {
      Username: user.Username,
      Name: user.Name,
      Role: user.Role,
      Position: user.Position,
      Department: user.Department
    },
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function verifySession(req) {
  try {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies[COOKIE_NAME];
    if (!token) return null;

    const dotIdx = token.indexOf('.');
    if (dotIdx === -1) return null;
    const encoded = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);

    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload || !payload.user || !payload.exp) return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload.user;
  } catch {
    return null;
  }
}

function setSessionCookie(req, res, token) {
  const isSecure = req.headers['x-forwarded-proto'] === 'https' || Boolean(process.env.VERCEL);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SEC}`
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const isSecure = req.headers['x-forwarded-proto'] === 'https' || Boolean(process.env.VERCEL);
  const parts = [
    `${COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// =====================================================================
// Supabase REST Helpers
// =====================================================================

function supabaseHeaders(apiKey, extraHeaders) {
  const headers = {
    apikey: apiKey,
    'Content-Type': 'application/json'
  };
  // Legacy service_role JWT (eyJ...) ใช้ Authorization: Bearer ได้
  // Secret key ใหม่ (sb_secret_...) ห้ามส่งใน Authorization header
  if (apiKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return Object.assign(headers, extraHeaders || {});
}

async function supabaseRequest(method, path, payload, extraHeaders) {
  const cfg = getSupabaseConfig();
  const options = {
    method: method.toUpperCase(),
    headers: supabaseHeaders(cfg.key, extraHeaders)
  };
  if (payload !== undefined && payload !== null) {
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(cfg.url + path, options);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return {
    ok: response.ok,
    status: response.status,
    text,
    data,
    contentRange: response.headers.get('content-range') || ''
  };
}

async function supabaseFetchAll(tablePathWithQuery) {
  const pageSize = 1000;
  const sep = tablePathWithQuery.includes('?') ? '&' : '?';

  const first = await supabaseRequest(
    'GET',
    `${tablePathWithQuery}${sep}limit=${pageSize}&offset=0`,
    null,
    { Prefer: 'count=exact' }
  );
  if (!first.ok) {
    throw new Error(`ดึงข้อมูลจาก Supabase ล้มเหลว (HTTP ${first.status}): ${first.text}`);
  }

  const allRows = Array.isArray(first.data) ? [...first.data] : [];
  if (allRows.length < pageSize) return allRows;

  // หากรู้จำนวนทั้งหมดจาก Content-Range ให้ดึงหน้าที่เหลือแบบขนาน
  const rangeMatch = first.contentRange.match(/\/(\d+)$/);
  if (rangeMatch) {
    const total = parseInt(rangeMatch[1], 10);
    const offsets = [];
    for (let off = pageSize; off < total; off += pageSize) {
      offsets.push(off);
    }
    const BATCH = 8;
    for (let i = 0; i < offsets.length; i += BATCH) {
      const slice = offsets.slice(i, i + BATCH);
      const responses = await Promise.all(
        slice.map((off) => supabaseRequest('GET', `${tablePathWithQuery}${sep}limit=${pageSize}&offset=${off}`))
      );
      for (const r of responses) {
        if (!r.ok) {
          throw new Error(`ดึงข้อมูลจาก Supabase ล้มเหลว (HTTP ${r.status}): ${r.text}`);
        }
        if (Array.isArray(r.data)) allRows.push(...r.data);
      }
    }
    return allRows;
  }

  // Fallback กรณีไม่มี Content-Range total
  let offset = pageSize;
  while (true) {
    const res = await supabaseRequest('GET', `${tablePathWithQuery}${sep}limit=${pageSize}&offset=${offset}`);
    if (!res.ok) {
      throw new Error(`ดึงข้อมูลจาก Supabase ล้มเหลว (HTTP ${res.status}): ${res.text}`);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    allRows.push(...rows);
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return allRows;
}

function getErrorText(res) {
  const msg = res.data && res.data.message ? String(res.data.message) : '';
  const details = res.data && res.data.details ? String(res.data.details) : '';
  return `${msg} ${details} ${res.text || ''}`;
}

function isDuplicateError(res) {
  return res.status === 409 || (res.data && res.data.code === '23505');
}

function isRecordCodeCollision(res) {
  if (!isDuplicateError(res)) return false;
  const errText = getErrorText(res);
  return errText.includes('data_log_record_code_key') || errText.includes('(record_code)');
}

function isPersonDateDuplicateError(res) {
  if (!isDuplicateError(res)) return false;
  const errText = getErrorText(res);
  return errText.includes('idx_data_log_unique_active_person_date') || errText.includes('work_date');
}

async function getNextRecordCodeNumber() {
  const rows = await supabaseFetchAll('/rest/v1/data_log?select=record_code');
  let maxNum = 0;
  for (const row of rows) {
    const m = String(row.record_code || '').match(/^WK-(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

function formatRecordCode(num) {
  return `WK-${String(num).padStart(4, '0')}`;
}

function normalizeName(val) {
  return (val === null || val === undefined ? '' : String(val)).trim().toLowerCase();
}

function formatIsoToBangkok(isoStr) {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return String(isoStr);
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(dt);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

function getTodayBangkok() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function formatThaiDate(dateStr) {
  if (!dateStr) return '';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return String(dateStr);
  const year = parseInt(parts[0], 10) + 543;
  const monthNames = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
  ];
  const month = monthNames[parseInt(parts[1], 10) - 1] || '';
  const day = parseInt(parts[2], 10);
  return `${day} ${month} ${year}`;
}

function escapeHtml(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// =====================================================================
// RPC Actions
// =====================================================================

async function authenticateUser(username, password) {
  const u = String(username || '').trim();
  const p = String(password || '').trim();
  if (!u || !p) {
    return { success: false, message: 'กรุณากรอกชื่อผู้ใช้งานและรหัสผ่าน' };
  }

  const res = await supabaseRequest('POST', '/rest/v1/rpc/authenticate_app_user', {
    p_username: u,
    p_password: p
  });

  if (!res.ok) {
    return {
      success: false,
      message: `ไม่สามารถเชื่อมต่อฐานข้อมูลได้ (HTTP ${res.status})`
    };
  }

  const rows = Array.isArray(res.data) ? res.data : [];
  if (rows.length === 0) {
    return { success: false, message: 'ชื่อผู้ใช้งาน หรือ รหัสผ่าน ไม่ถูกต้อง' };
  }

  const row = rows[0];
  return {
    success: true,
    user: {
      Username: row.username,
      Name: row.name,
      Role: row.role,
      Position: row.position,
      Department: row.department
    }
  };
}

async function getPersonnelList() {
  const rows = await supabaseFetchAll(
    '/rest/v1/personnel_master?select=name,position,department&order=name.asc'
  );
  return rows.map((row) => ({
    Name: row.name || '',
    Position: row.position || '',
    Department: row.department || ''
  }));
}

async function getData() {
  const rows = await supabaseFetchAll(
    '/rest/v1/data_log?select=record_code,created_at,name,position,department,work_date,work_type,status,recorded_by,notes&order=work_date.desc,id.desc'
  );
  return rows.map((row) => ({
    ID: row.record_code,
    Timestamp: formatIsoToBangkok(row.created_at),
    Name: row.name || '',
    Position: row.position || '',
    Department: row.department || '',
    Work_Date: row.work_date || '',
    Work_Type: row.work_type || '',
    Status: row.status || 'รอดำเนินการ',
    Recorded_By: row.recorded_by || '',
    Notes: row.notes || ''
  }));
}

async function saveRecord(record, session) {
  const desiredStatus = String(record.Status || 'รอดำเนินการ').trim();
  const payload = {
    name: String(record.Name || '').trim(),
    position: String(record.Position || '').trim(),
    department: String(record.Department || '').trim(),
    work_date: String(record.Work_Date || '').trim(),
    work_type: String(record.Work_Type || '').trim(),
    status: session.Role === 'admin' ? desiredStatus : 'รอดำเนินการ',
    recorded_by: String(record.Recorded_By || session.Name || 'System').trim(),
    notes: String(record.Notes || '').trim()
  };

  let res = await supabaseRequest('POST', '/rest/v1/data_log', payload, {
    Prefer: 'return=representation'
  });

  // หาก record_code (WK-xxxx) ชนเพราะ sequence ยังไม่ตรงกับข้อมูลเดิม ให้คำนวณรหัสใหม่แล้วลองซ้ำ
  if (!res.ok && isRecordCodeCollision(res)) {
    let nextNum = await getNextRecordCodeNumber();
    for (let attempt = 0; attempt < 5; attempt++) {
      const retryPayload = Object.assign({}, payload, { record_code: formatRecordCode(nextNum) });
      res = await supabaseRequest('POST', '/rest/v1/data_log', retryPayload, {
        Prefer: 'return=representation'
      });
      if (res.ok || !isRecordCodeCollision(res)) break;
      nextNum++;
    }
  }

  if (!res.ok) {
    if (isPersonDateDuplicateError(res)) {
      throw new Error(
        `กำลังพลรายนี้ได้ลงทะเบียนปฏิบัติงานในวันที่ ${formatThaiDate(payload.work_date)} แล้ว ไม่สามารถบันทึกงานซ้ำซ้อนในวันเดียวกันได้`
      );
    }
    throw new Error(`บันทึกข้อมูลล้มเหลว (HTTP ${res.status}): ${res.data?.message || res.text}`);
  }

  const inserted = Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
  return { success: true, id: inserted ? inserted.record_code : '' };
}

async function saveBulkRecords(records, session) {
  if (session.Role !== 'admin') {
    throw new Error('เฉพาะผู้ดูแลระบบ (admin) เท่านั้นที่สามารถนำเข้าข้อมูลแบบกลุ่มได้');
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { success: true, insertedCount: 0, skippedCount: 0, skippedList: [], ids: [] };
  }

  const dateSet = new Set();
  for (const r of records) {
    const d = String(r.Work_Date || '').trim();
    if (d) dateSet.add(d);
  }
  const uniqueDates = Array.from(dateSet);
  const existingSet = new Set();

  for (let i = 0; i < uniqueDates.length; i += 50) {
    const dateChunk = uniqueDates.slice(i, i + 50).map(encodeURIComponent).join(',');
    const query = `/rest/v1/data_log?select=name,work_date&status=neq.${encodeURIComponent('ยกเลิก')}&work_date=in.(${dateChunk})`;
    const existingRows = await supabaseFetchAll(query);
    for (const row of existingRows) {
      existingSet.add(`${normalizeName(row.name)}|${row.work_date}`);
    }
  }

  const toInsert = [];
  const batchSet = new Set();
  const skipped = [];

  for (const rec of records) {
    const name = String(rec.Name || '').trim();
    const workDate = String(rec.Work_Date || '').trim();
    const dupKey = `${normalizeName(name)}|${workDate}`;

    if (existingSet.has(dupKey) || batchSet.has(dupKey)) {
      skipped.push(`${name} (${formatThaiDate(workDate)})`);
      continue;
    }

    batchSet.add(dupKey);
    toInsert.push({
      name,
      position: String(rec.Position || '').trim(),
      department: String(rec.Department || '').trim(),
      work_date: workDate,
      work_type: String(rec.Work_Type || 'เวรรักษาการณ์').trim(),
      status: String(rec.Status || 'อนุมัติแล้ว').trim(),
      recorded_by: String(rec.Recorded_By || session.Name || 'System').trim(),
      notes: String(rec.Notes || '').trim()
    });
  }

  const savedIds = [];
  const CHUNK_SIZE = 200;

  for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
    const chunk = toInsert.slice(i, i + CHUNK_SIZE);
    const res = await supabaseRequest('POST', '/rest/v1/data_log', chunk, {
      Prefer: 'return=representation'
    });

    if (res.ok && Array.isArray(res.data)) {
      for (const row of res.data) savedIds.push(row.record_code);
    } else if (isRecordCodeCollision(res)) {
      let nextNum = await getNextRecordCodeNumber();
      const numberedChunk = chunk.map((item) =>
        Object.assign({}, item, { record_code: formatRecordCode(nextNum++) })
      );
      const retryRes = await supabaseRequest('POST', '/rest/v1/data_log', numberedChunk, {
        Prefer: 'return=representation'
      });
      if (retryRes.ok && Array.isArray(retryRes.data)) {
        for (const row of retryRes.data) savedIds.push(row.record_code);
      } else {
        for (const item of numberedChunk) {
          const single = await supabaseRequest('POST', '/rest/v1/data_log', item, {
            Prefer: 'return=representation'
          });
          if (single.ok && Array.isArray(single.data) && single.data.length > 0) {
            savedIds.push(single.data[0].record_code);
          } else if (isPersonDateDuplicateError(single)) {
            skipped.push(`${item.name} (${formatThaiDate(item.work_date)})`);
          } else {
            throw new Error(`บันทึกข้อมูลล้มเหลว (HTTP ${single.status}): ${single.data?.message || single.text}`);
          }
        }
      }
    } else if (isPersonDateDuplicateError(res)) {
      for (const item of chunk) {
        const single = await supabaseRequest('POST', '/rest/v1/data_log', item, {
          Prefer: 'return=representation'
        });
        if (single.ok && Array.isArray(single.data) && single.data.length > 0) {
          savedIds.push(single.data[0].record_code);
        } else if (isPersonDateDuplicateError(single)) {
          skipped.push(`${item.name} (${formatThaiDate(item.work_date)})`);
        } else {
          throw new Error(`บันทึกข้อมูลล้มเหลว (HTTP ${single.status}): ${single.data?.message || single.text}`);
        }
      }
    } else {
      throw new Error(`บันทึกข้อมูลแบบกลุ่มล้มเหลว (HTTP ${res.status}): ${res.data?.message || res.text}`);
    }
  }

  return {
    success: true,
    insertedCount: savedIds.length,
    skippedCount: skipped.length,
    skippedList: skipped,
    ids: savedIds
  };
}

async function updateRecord(record, session) {
  const id = String(record.ID || '').trim();
  if (!id) throw new Error('ไม่พบรหัสรายการที่ต้องการแก้ไข');

  const payload = {
    name: String(record.Name || '').trim(),
    position: String(record.Position || '').trim(),
    department: String(record.Department || '').trim(),
    work_date: String(record.Work_Date || '').trim(),
    work_type: String(record.Work_Type || '').trim(),
    recorded_by: String(record.Recorded_By || session.Name || 'System').trim(),
    notes: String(record.Notes || '').trim()
  };

  if (session.Role === 'admin' && record.Status) {
    payload.status = String(record.Status).trim();
  }

  const res = await supabaseRequest(
    'PATCH',
    `/rest/v1/data_log?record_code=eq.${encodeURIComponent(id)}`,
    payload,
    { Prefer: 'return=representation' }
  );

  if (!res.ok) {
    if (isPersonDateDuplicateError(res)) {
      throw new Error(
        `กำลังพลรายนี้ได้ลงทะเบียนปฏิบัติงานในวันที่ ${formatThaiDate(payload.work_date)} แล้ว ไม่สามารถแก้ไขหรือจองงานซ้ำซ้อนในวันเดียวกันได้`
      );
    }
    throw new Error(`อัปเดตข้อมูลล้มเหลว (HTTP ${res.status}): ${res.data?.message || res.text}`);
  }

  if (!Array.isArray(res.data) || res.data.length === 0) {
    throw new Error(`ไม่พบข้อมูลรายการที่ต้องการแก้ไข (ID: ${id})`);
  }

  return { success: true };
}

async function updateStatus(id, newStatus, editorName, session) {
  const recordCode = String(id || '').trim();
  const statusVal = String(newStatus || '').trim();
  if (!recordCode) throw new Error('ไม่พบรหัสรายการที่ต้องการอัปเดตสถานะ');

  if (session.Role !== 'admin' && statusVal !== 'ยกเลิก') {
    throw new Error('เฉพาะผู้ดูแลระบบ (admin) เท่านั้นที่สามารถอนุมัติรายการได้');
  }

  const res = await supabaseRequest(
    'PATCH',
    `/rest/v1/data_log?record_code=eq.${encodeURIComponent(recordCode)}`,
    {
      status: statusVal,
      recorded_by: String(editorName || session.Name || 'System').trim()
    },
    { Prefer: 'return=representation' }
  );

  if (!res.ok) {
    if (isPersonDateDuplicateError(res)) {
      throw new Error('ไม่สามารถเปลี่ยนสถานะได้ เนื่องจากกำลังพลรายนี้มีรายการอื่นที่ยังไม่ยกเลิกในวันเดียวกันแล้ว');
    }
    throw new Error(`อัปเดตสถานะล้มเหลว (HTTP ${res.status}): ${res.data?.message || res.text}`);
  }

  if (!Array.isArray(res.data) || res.data.length === 0) {
    throw new Error('ไม่พบข้อมูลรายการที่ต้องการอัปเดตสถานะ');
  }

  return { success: true };
}

async function deleteRecord(id, session) {
  if (session.Role !== 'admin') {
    throw new Error('เฉพาะผู้ดูแลระบบ (admin) เท่านั้นที่สามารถลบรายการได้');
  }
  const recordCode = String(id || '').trim();
  if (!recordCode) throw new Error('ไม่พบรหัสรายการที่ต้องการลบ');

  const res = await supabaseRequest(
    'DELETE',
    `/rest/v1/data_log?record_code=eq.${encodeURIComponent(recordCode)}`,
    null,
    { Prefer: 'return=representation' }
  );

  if (!res.ok) {
    throw new Error(`ลบข้อมูลล้มเหลว (HTTP ${res.status}): ${res.text}`);
  }

  if (!Array.isArray(res.data) || res.data.length === 0) {
    throw new Error('ไม่พบข้อมูลรายการที่ต้องการลบ');
  }

  return { success: true };
}

async function generatePDFReport(filters) {
  const f = filters || {};
  const data = await getData();

  const filtered = data.filter((row) => {
    if (f.startDate && row.Work_Date < f.startDate) return false;
    if (f.endDate && row.Work_Date > f.endDate) return false;
    if (f.department && row.Department !== f.department) return false;
    if (f.workType && row.Work_Type.indexOf(f.workType) !== 0) return false;
    if (f.status && row.Status !== f.status) return false;
    if (f.name && row.Name.toLowerCase().indexOf(String(f.name).toLowerCase()) === -1) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (a.Work_Date !== b.Work_Date) return a.Work_Date.localeCompare(b.Work_Date);
    return a.Name.localeCompare(b.Name);
  });

  const filtersArray = [];
  if (f.startDate || f.endDate) {
    let range = '';
    if (f.startDate) range += `ตั้งแต่วันที่ ${escapeHtml(formatThaiDate(f.startDate))}`;
    if (f.endDate) range += ` ถึงวันที่ ${escapeHtml(formatThaiDate(f.endDate))}`;
    filtersArray.push(`<b>ช่วงเวลา:</b> ${range}`);
  } else {
    filtersArray.push('<b>ช่วงเวลา:</b> ทั้งหมด');
  }
  if (f.department) filtersArray.push(`<b>สังกัด:</b> ${escapeHtml(f.department)}`);
  if (f.workType) filtersArray.push(`<b>ประเภทภารกิจ:</b> ${escapeHtml(f.workType)}`);
  if (f.status) filtersArray.push(`<b>สถานะรายการ:</b> ${escapeHtml(f.status)}`);
  if (f.name) filtersArray.push(`<b>คำค้นหาชื่อ:</b> ${escapeHtml(f.name)}`);

  const rowsHtml = filtered.length === 0
    ? '<tr><td colspan="7" class="text-center" style="padding:15px;color:#888;">ไม่พบรายการวันปฏิบัติงานที่ตรงตามเงื่อนไขที่กำหนด</td></tr>'
    : filtered.map((item, i) => {
        let badge = '<span class="badge bg-danger">ยกเลิก</span>';
        if (item.Status === 'อนุมัติแล้ว') {
          badge = '<span class="badge bg-success">อนุมัติแล้ว</span>';
        } else if (item.Status === 'รอดำเนินการ') {
          badge = '<span class="badge bg-warning">รอดำเนินการ</span>';
        }
        const notesHtml = item.Notes
          ? `<br><span style="color:#666;font-size:10px;">หมายเหตุ: ${escapeHtml(item.Notes)}</span>`
          : '';
        return `<tr>
          <td class="text-center">${i + 1}</td>
          <td class="text-center">${escapeHtml(item.ID)}</td>
          <td><b>${escapeHtml(item.Name)}</b><br><span style="color:#666;font-size:10px;">${escapeHtml(item.Position)}</span></td>
          <td>${escapeHtml(item.Department)}</td>
          <td class="text-center">${escapeHtml(formatThaiDate(item.Work_Date))}</td>
          <td>${escapeHtml(item.Work_Type)}${notesHtml}</td>
          <td class="text-center">${badge}</td>
        </tr>`;
      }).join('');

  const html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8">
  <title>รายงานวันปฏิบัติงานกำลังพล - กองพลทหารช่าง</title>
  <style>
    @import url("https://fonts.googleapis.com/css2?family=Sarabun:wght@300;400;600;700&display=swap");
    body { font-family: "Sarabun", sans-serif; font-size: 13px; color: #333; line-height: 1.5; padding: 20px; max-width: 1100px; margin: 0 auto; }
    .print-bar { text-align: right; margin-bottom: 15px; }
    .print-btn { background: #2E4F4F; color: #fff; border: 0; padding: 8px 18px; border-radius: 6px; font-family: inherit; font-size: 14px; cursor: pointer; }
    .header { text-align: center; margin-bottom: 20px; border-bottom: 2px double #2E4F4F; padding-bottom: 10px; }
    .header h2 { margin: 0 0 5px 0; color: #2E4F4F; font-size: 18px; }
    .header p { margin: 5px 0 0 0; color: #555; font-size: 12px; }
    .meta-info { margin-bottom: 15px; font-size: 12px; background-color: #f7f9f9; padding: 8px; border-left: 4px solid #2E4F4F; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 11px; }
    th, td { border: 1px solid #bbb; padding: 6px 8px; text-align: left; }
    th { background-color: #2E4F4F; color: #ffffff; font-weight: bold; text-align: center; }
    tr:nth-child(even) { background-color: #fcfcfc; }
    .text-center { text-align: center; }
    .badge { display: inline-block; padding: 2px 6px; font-size: 9px; font-weight: bold; border-radius: 3px; color: #fff; text-align: center; }
    .bg-success { background-color: #28a745; }
    .bg-warning { background-color: #ffc107; color: #212529; }
    .bg-danger { background-color: #dc3545; }
    .footer { margin-top: 40px; text-align: right; }
    .sign-area { margin-top: 30px; display: inline-block; text-align: center; width: 220px; }
    .sign-line { border-bottom: 1px dotted #333; margin-bottom: 5px; height: 25px; }
    @media print {
      .print-bar { display: none; }
      body { padding: 0; }
      th { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .badge { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="print-bar">
    <button class="print-btn" onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button>
  </div>
  <div class="header">
    <h2>รายงานการจัดเวรและวันปฏิบัติงานกำลังพล</h2>
    <h2>กองพลทหารช่าง</h2>
    <p>พิมพ์ข้อมูล ณ วันที่ ${escapeHtml(formatThaiDate(getTodayBangkok()))}</p>
  </div>
  <div class="meta-info">${filtersArray.join(' | ')}</div>
  <table>
    <thead>
      <tr>
        <th style="width:5%;">ลำดับ</th>
        <th style="width:10%;">รหัสรายการ</th>
        <th style="width:25%;">ยศ - ชื่อ - นามสกุล / ตำแหน่ง</th>
        <th style="width:15%;">สังกัดหน่วย</th>
        <th style="width:15%;">วันที่ปฏิบัติงาน</th>
        <th style="width:18%;">ประเภทงาน</th>
        <th style="width:12%;">สถานะ</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div style="margin-top:15px;font-size:12px;">
    รวมกำลังพลปฏิบัติงานทั้งสิ้น <strong>${filtered.length}</strong> นาย/ครั้ง
  </div>
  <div class="footer">
    <div class="sign-area">
      <p>ผู้เสนอรายงาน</p>
      <div class="sign-line"></div>
      <p>(.......................................................)</p>
      <p>เจ้าหน้าที่กำลังพล กองพลทหารช่าง</p>
    </div>
  </div>
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 400);
    });
  </script>
</body>
</html>`;

  return { type: 'html_report', html };
}

// =====================================================================
// Vercel Serverless Handler
// =====================================================================

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      res.status(400).json({ ok: false, error: 'Invalid JSON body' });
      return;
    }
  }

  const fn = body && typeof body.fn === 'string' ? body.fn : '';
  const args = body && Array.isArray(body.args) ? body.args : [];

  try {
    if (fn === 'logout') {
      clearSessionCookie(req, res);
      res.status(200).json({ ok: true, result: { success: true } });
      return;
    }

    if (fn === 'authenticateUser') {
      const authResult = await authenticateUser(args[0], args[1]);
      if (authResult.success && authResult.user) {
        setSessionCookie(req, res, signSession(authResult.user));
      }
      res.status(200).json({ ok: true, result: authResult });
      return;
    }

    // All other endpoints require a valid signed session cookie
    const session = verifySession(req);
    if (!session) {
      res.status(401).json({ ok: false, error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
      return;
    }

    let result;
    switch (fn) {
      case 'getPersonnelList':
        result = await getPersonnelList();
        break;
      case 'getData':
        result = await getData();
        break;
      case 'saveRecord':
        result = await saveRecord(args[0] || {}, session);
        break;
      case 'saveBulkRecords':
        result = await saveBulkRecords(args[0] || [], session);
        break;
      case 'updateRecord':
        result = await updateRecord(args[0] || {}, session);
        break;
      case 'updateStatus':
        result = await updateStatus(args[0], args[1], args[2], session);
        break;
      case 'deleteRecord':
        result = await deleteRecord(args[0], session);
        break;
      case 'generatePDFReport':
        result = await generatePDFReport(args[0] || {});
        break;
      default:
        res.status(400).json({ ok: false, error: `Unknown action: ${fn}` });
        return;
    }

    res.status(200).json({ ok: true, result });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err && err.message ? err.message : 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์'
    });
  }
};
