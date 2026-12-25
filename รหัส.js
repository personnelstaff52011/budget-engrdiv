/**
 * Web Application - ระบบวันปฏิบัติงานกำลังพล กองพลทหารช่าง
 * Backend script (รหัส.js) - เชื่อมต่อฐานข้อมูล Supabase ผ่าน REST API
 *
 * การตั้งค่าที่จำเป็น (Apps Script -> Project Settings -> Script Properties):
 *   - SUPABASE_URL              : เช่น https://xxxxxxxxxxxx.supabase.co
 *   - SUPABASE_SERVICE_ROLE_KEY : Secret key (sb_secret_...) หรือ legacy service_role key
 */

// ยังเก็บไว้สำหรับฟังก์ชันย้ายข้อมูลจาก Google Sheets -> Supabase (SyncToSupabase.js)
var SPREADSHEET_ID = "1r-DYokvj-o4lkmaHBaTV-zVQ-Os85DoAPHRF56Ve4Nk";

function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  return template.evaluate()
    .setTitle('ระบบวันปฏิบัติงานกำลังพล - กองพลทหารช่าง')
    .setSandboxMode(HtmlService.SandboxMode.IFRAME)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Helper function to include HTML files in the main template
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Helper to get the active spreadsheet (ใช้โดย SyncToSupabase.js)
 */
function getActiveSS() {
  var ss = null;
  try {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  } catch (e) {
    // Ignore error and try standalone ID fallback
  }

  if (!ss && SPREADSHEET_ID) {
    try {
      ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    } catch (e) {
      throw new Error("ไม่สามารถเปิด Google Sheet ผ่าน SPREADSHEET_ID ที่ระบุได้: " + e.message);
    }
  }

  if (!ss) {
    throw new Error("ไม่สามารถเชื่อมต่อ Google Sheets ได้: กรุณาระบุ SPREADSHEET_ID ในไฟล์ รหัส.js");
  }

  return ss;
}

// =====================================================================
// Supabase REST API Helpers
// =====================================================================

function getSupabaseConfig_() {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty("SUPABASE_URL") || "").trim().replace(/\/+$/, "");
  var key = (props.getProperty("SUPABASE_SERVICE_ROLE_KEY") || "").trim();

  if (!url || !key) {
    throw new Error(
      "ยังไม่ได้ตั้งค่า SUPABASE_URL หรือ SUPABASE_SERVICE_ROLE_KEY ใน Project Settings -> Script Properties"
    );
  }
  return { url: url, key: key };
}

function supabaseHeaders_(apiKey, extraHeaders) {
  var headers = {
    "apikey": apiKey,
    "Content-Type": "application/json"
  };
  // Legacy service_role JWT (eyJ...) ส่งใน Authorization: Bearer ได้
  // Secret key ใหม่ (sb_secret_...) ห้ามส่งใน Authorization header
  if (apiKey.indexOf("eyJ") === 0) {
    headers["Authorization"] = "Bearer " + apiKey;
  }
  if (extraHeaders) {
    for (var k in extraHeaders) {
      headers[k] = extraHeaders[k];
    }
  }
  return headers;
}

function supabaseRequest_(method, path, payload, extraHeaders) {
  var cfg = getSupabaseConfig_();
  var options = {
    method: method,
    headers: supabaseHeaders_(cfg.key, extraHeaders),
    muteHttpExceptions: true
  };
  if (payload !== undefined && payload !== null) {
    options.payload = JSON.stringify(payload);
  }

  var res = UrlFetchApp.fetch(cfg.url + path, options);
  var statusCode = res.getResponseCode();
  var text = res.getContentText();
  var json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch (e) {
      json = null;
    }
  }

  return {
    ok: statusCode >= 200 && statusCode < 300,
    status: statusCode,
    text: text,
    data: json,
    headers: res.getHeaders()
  };
}

function getHeaderCaseInsensitive_(headers, name) {
  if (!headers) return "";
  var target = name.toLowerCase();
  for (var k in headers) {
    if (k.toLowerCase() === target) return String(headers[k] || "");
  }
  return "";
}

function supabaseFetchAll_(tablePathWithQuery) {
  var cfg = getSupabaseConfig_();
  var pageSize = 1000;
  var sep = tablePathWithQuery.indexOf("?") === -1 ? "?" : "&";

  var first = supabaseRequest_(
    "get",
    tablePathWithQuery + sep + "limit=" + pageSize + "&offset=0",
    null,
    { "Prefer": "count=exact" }
  );
  if (!first.ok) {
    throw new Error("ดึงข้อมูลจาก Supabase ล้มเหลว (HTTP " + first.status + "): " + first.text);
  }

  var allRows = Array.isArray(first.data) ? first.data.slice() : [];
  if (allRows.length < pageSize) {
    return allRows;
  }

  // หากรู้จำนวนทั้งหมดจาก Content-Range ให้ดึงหน้าที่เหลือแบบขนานด้วย UrlFetchApp.fetchAll
  var contentRange = getHeaderCaseInsensitive_(first.headers, "content-range");
  var match = contentRange.match(/\/(\d+)$/);
  if (match) {
    var total = parseInt(match[1], 10);
    var offsets = [];
    for (var off = pageSize; off < total; off += pageSize) {
      offsets.push(off);
    }
    var reqHeaders = supabaseHeaders_(cfg.key, null);
    var BATCH = 8;
    for (var b = 0; b < offsets.length; b += BATCH) {
      var batchOffsets = offsets.slice(b, b + BATCH);
      var requests = batchOffsets.map(function(o) {
        return {
          url: cfg.url + tablePathWithQuery + sep + "limit=" + pageSize + "&offset=" + o,
          method: "get",
          headers: reqHeaders,
          muteHttpExceptions: true
        };
      });
      var responses = UrlFetchApp.fetchAll(requests);
      for (var rIdx = 0; rIdx < responses.length; rIdx++) {
        var r = responses[rIdx];
        var code = r.getResponseCode();
        var body = r.getContentText();
        if (code < 200 || code >= 300) {
          throw new Error("ดึงข้อมูลจาก Supabase ล้มเหลว (HTTP " + code + "): " + body);
        }
        var parsed = body ? JSON.parse(body) : [];
        if (Array.isArray(parsed)) {
          for (var p = 0; p < parsed.length; p++) {
            allRows.push(parsed[p]);
          }
        }
      }
    }
    return allRows;
  }

  // Fallback กรณีไม่มี Content-Range total
  var offset = pageSize;
  while (true) {
    var path = tablePathWithQuery + sep + "limit=" + pageSize + "&offset=" + offset;
    var res = supabaseRequest_("get", path, null, null);
    if (!res.ok) {
      throw new Error("ดึงข้อมูลจาก Supabase ล้มเหลว (HTTP " + res.status + "): " + res.text);
    }
    var rows = Array.isArray(res.data) ? res.data : [];
    for (var i = 0; i < rows.length; i++) {
      allRows.push(rows[i]);
    }
    if (rows.length < pageSize) {
      break;
    }
    offset += pageSize;
  }
  return allRows;
}

function getErrorText_(res) {
  var msg = res.data && res.data.message ? String(res.data.message) : "";
  var details = res.data && res.data.details ? String(res.data.details) : "";
  return msg + " " + details + " " + (res.text || "");
}

function isDuplicateError_(res) {
  if (res.status === 409) return true;
  if (res.data && res.data.code === "23505") return true;
  return false;
}

function isRecordCodeCollision_(res) {
  if (!isDuplicateError_(res)) return false;
  var errText = getErrorText_(res);
  return errText.indexOf("data_log_record_code_key") !== -1 || errText.indexOf("(record_code)") !== -1;
}

function isPersonDateDuplicateError_(res) {
  if (!isDuplicateError_(res)) return false;
  var errText = getErrorText_(res);
  return errText.indexOf("idx_data_log_unique_active_person_date") !== -1 || errText.indexOf("work_date") !== -1;
}

function getNextRecordCodeNumber_() {
  var rows = supabaseFetchAll_("/rest/v1/data_log?select=record_code");
  var maxNum = 0;
  for (var i = 0; i < rows.length; i++) {
    var m = String(rows[i].record_code || "").match(/^WK-(\d+)$/);
    if (m) {
      var n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

function formatRecordCode_(num) {
  return "WK-" + String(num).padStart(4, "0");
}

function formatIsoToBangkok_(isoStr) {
  if (!isoStr) return "";
  var dt = new Date(isoStr);
  if (isNaN(dt.getTime())) return isoStr.toString();
  return Utilities.formatDate(dt, "GMT+7", "yyyy-MM-dd HH:mm:ss");
}

function normalizeName_(val) {
  return (val === null || val === undefined ? "" : val.toString()).trim().toLowerCase();
}

// =====================================================================
// Authentication
// =====================================================================

/**
 * Authenticate user credentials via Supabase RPC (bcrypt)
 */
function authenticateUser(username, password) {
  try {
    var u = (username || "").toString().trim();
    var p = (password || "").toString().trim();
    if (!u || !p) {
      return { success: false, message: "กรุณากรอกชื่อผู้ใช้งานและรหัสผ่าน" };
    }

    var res = supabaseRequest_("post", "/rest/v1/rpc/authenticate_app_user", {
      p_username: u,
      p_password: p
    });

    if (!res.ok) {
      return {
        success: false,
        message: "ไม่สามารถเชื่อมต่อฐานข้อมูลได้ (HTTP " + res.status + "): " + res.text
      };
    }

    var rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length === 0) {
      return { success: false, message: "ชื่อผู้ใช้งาน หรือ รหัสผ่าน ไม่ถูกต้อง" };
    }

    var row = rows[0];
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
  } catch (e) {
    return { success: false, message: e.message || "ไม่สามารถเชื่อมต่อฐานข้อมูลได้" };
  }
}

// =====================================================================
// Read Operations
// =====================================================================

/**
 * Fetch all personnel records
 */
function getPersonnelList() {
  var rows = supabaseFetchAll_(
    "/rest/v1/personnel_master?select=name,position,department&order=name.asc"
  );
  return rows.map(function(row) {
    return {
      Name: row.name || "",
      Position: row.position || "",
      Department: row.department || ""
    };
  });
}

/**
 * Fetch all work log records (รองรับมากกว่า 1,000 แถวอัตโนมัติ)
 */
function getData() {
  var rows = supabaseFetchAll_(
    "/rest/v1/data_log?select=record_code,created_at,name,position,department,work_date,work_type,status,recorded_by,notes&order=work_date.desc,id.desc"
  );
  return rows.map(function(row) {
    return {
      ID: row.record_code,
      Timestamp: formatIsoToBangkok_(row.created_at),
      Name: row.name || "",
      Position: row.position || "",
      Department: row.department || "",
      Work_Date: row.work_date || "",
      Work_Type: row.work_type || "",
      Status: row.status || "รอดำเนินการ",
      Recorded_By: row.recorded_by || "",
      Notes: row.notes || ""
    };
  });
}

// =====================================================================
// Write Operations
// =====================================================================

/**
 * Save new record
 */
function saveRecord(record) {
  var payload = {
    name: (record.Name || "").toString().trim(),
    position: (record.Position || "").toString().trim(),
    department: (record.Department || "").toString().trim(),
    work_date: (record.Work_Date || "").toString().trim(),
    work_type: (record.Work_Type || "").toString().trim(),
    status: (record.Status || "รอดำเนินการ").toString().trim(),
    recorded_by: (record.Recorded_By || "System").toString().trim(),
    notes: (record.Notes || "").toString().trim()
  };

  var res = supabaseRequest_(
    "post",
    "/rest/v1/data_log",
    payload,
    { "Prefer": "return=representation" }
  );

  // หาก record_code (WK-xxxx) ชนเพราะ sequence ยังไม่ตรงกับข้อมูลเดิม ให้คำนวณรหัสใหม่แล้วลองซ้ำ
  if (!res.ok && isRecordCodeCollision_(res)) {
    var nextNum = getNextRecordCodeNumber_();
    for (var attempt = 0; attempt < 5; attempt++) {
      var retryPayload = Object.assign({}, payload, { record_code: formatRecordCode_(nextNum) });
      res = supabaseRequest_(
        "post",
        "/rest/v1/data_log",
        retryPayload,
        { "Prefer": "return=representation" }
      );
      if (res.ok || !isRecordCodeCollision_(res)) break;
      nextNum++;
    }
  }

  if (!res.ok) {
    if (isPersonDateDuplicateError_(res)) {
      throw new Error(
        "กำลังพลรายนี้ได้ลงทะเบียนปฏิบัติงานในวันที่ " +
        formatThaiDate(payload.work_date) +
        " แล้ว ไม่สามารถบันทึกงานซ้ำซ้อนในวันเดียวกันได้"
      );
    }
    throw new Error("บันทึกข้อมูลล้มเหลว (HTTP " + res.status + "): " + ((res.data && res.data.message) || res.text));
  }

  var inserted = Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
  return {
    success: true,
    id: inserted ? inserted.record_code : ""
  };
}

/**
 * Save multiple records (ตรวจซ้ำทั้งในฐานข้อมูลและในชุดนำเข้า)
 */
function saveBulkRecords(records) {
  if (!records || records.length === 0) {
    return { success: true, insertedCount: 0, skippedCount: 0, skippedList: [], ids: [] };
  }

  // รวบรวมวันที่ไม่ซ้ำเพื่อดึงรายการที่ยังไม่ถูกยกเลิกจาก DB มาตรวจซ้ำ
  var dateMap = {};
  for (var i = 0; i < records.length; i++) {
    var d = (records[i].Work_Date || "").toString().trim();
    if (d) dateMap[d] = true;
  }
  var uniqueDates = Object.keys(dateMap);
  var existingSet = {};

  for (var j = 0; j < uniqueDates.length; j += 50) {
    var dateChunk = uniqueDates.slice(j, j + 50);
    var encodedDates = dateChunk.map(encodeURIComponent).join(",");
    var query =
      "/rest/v1/data_log?select=name,work_date&status=neq." +
      encodeURIComponent("ยกเลิก") +
      "&work_date=in.(" + encodedDates + ")";
    var existingRows = supabaseFetchAll_(query);
    for (var k = 0; k < existingRows.length; k++) {
      var key = normalizeName_(existingRows[k].name) + "|" + existingRows[k].work_date;
      existingSet[key] = true;
    }
  }

  var toInsert = [];
  var batchSet = {};
  var skipped = [];

  for (var m = 0; m < records.length; m++) {
    var rec = records[m];
    var name = (rec.Name || "").toString().trim();
    var workDate = (rec.Work_Date || "").toString().trim();
    var dupKey = normalizeName_(name) + "|" + workDate;

    if (existingSet[dupKey] || batchSet[dupKey]) {
      skipped.push(name + " (" + formatThaiDate(workDate) + ")");
      continue;
    }

    batchSet[dupKey] = true;
    toInsert.push({
      name: name,
      position: (rec.Position || "").toString().trim(),
      department: (rec.Department || "").toString().trim(),
      work_date: workDate,
      work_type: (rec.Work_Type || "เวรรักษาการณ์").toString().trim(),
      status: (rec.Status || "อนุมัติแล้ว").toString().trim(),
      recorded_by: (rec.Recorded_By || "System").toString().trim(),
      notes: (rec.Notes || "").toString().trim()
    });
  }

  var savedIds = [];
  var CHUNK_SIZE = 200;

  for (var c = 0; c < toInsert.length; c += CHUNK_SIZE) {
    var chunk = toInsert.slice(c, c + CHUNK_SIZE);
    var res = supabaseRequest_(
      "post",
      "/rest/v1/data_log",
      chunk,
      { "Prefer": "return=representation" }
    );

    if (res.ok && Array.isArray(res.data)) {
      for (var n = 0; n < res.data.length; n++) {
        savedIds.push(res.data[n].record_code);
      }
    } else if (isRecordCodeCollision_(res)) {
      var nextNum = getNextRecordCodeNumber_();
      var numberedChunk = chunk.map(function(item) {
        return Object.assign({}, item, { record_code: formatRecordCode_(nextNum++) });
      });
      var retryRes = supabaseRequest_(
        "post",
        "/rest/v1/data_log",
        numberedChunk,
        { "Prefer": "return=representation" }
      );
      if (retryRes.ok && Array.isArray(retryRes.data)) {
        for (var rn = 0; rn < retryRes.data.length; rn++) {
          savedIds.push(retryRes.data[rn].record_code);
        }
      } else {
        for (var rp = 0; rp < numberedChunk.length; rp++) {
          var singleRetry = supabaseRequest_(
            "post",
            "/rest/v1/data_log",
            numberedChunk[rp],
            { "Prefer": "return=representation" }
          );
          if (singleRetry.ok && Array.isArray(singleRetry.data) && singleRetry.data.length > 0) {
            savedIds.push(singleRetry.data[0].record_code);
          } else if (isPersonDateDuplicateError_(singleRetry)) {
            skipped.push(numberedChunk[rp].name + " (" + formatThaiDate(numberedChunk[rp].work_date) + ")");
          } else {
            throw new Error("บันทึกข้อมูลล้มเหลว (HTTP " + singleRetry.status + "): " + ((singleRetry.data && singleRetry.data.message) || singleRetry.text));
          }
        }
      }
    } else if (isPersonDateDuplicateError_(res)) {
      for (var p = 0; p < chunk.length; p++) {
        var singleRes = supabaseRequest_(
          "post",
          "/rest/v1/data_log",
          chunk[p],
          { "Prefer": "return=representation" }
        );
        if (singleRes.ok && Array.isArray(singleRes.data) && singleRes.data.length > 0) {
          savedIds.push(singleRes.data[0].record_code);
        } else if (isPersonDateDuplicateError_(singleRes)) {
          skipped.push(chunk[p].name + " (" + formatThaiDate(chunk[p].work_date) + ")");
        } else {
          throw new Error("บันทึกข้อมูลล้มเหลว (HTTP " + singleRes.status + "): " + ((singleRes.data && singleRes.data.message) || singleRes.text));
        }
      }
    } else {
      throw new Error("บันทึกข้อมูลแบบกลุ่มล้มเหลว (HTTP " + res.status + "): " + ((res.data && res.data.message) || res.text));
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

/**
 * Update whole record
 */
function updateRecord(record) {
  var id = (record.ID || "").toString().trim();
  if (!id) {
    throw new Error("ไม่พบรหัสรายการที่ต้องการแก้ไข");
  }

  var payload = {
    name: (record.Name || "").toString().trim(),
    position: (record.Position || "").toString().trim(),
    department: (record.Department || "").toString().trim(),
    work_date: (record.Work_Date || "").toString().trim(),
    work_type: (record.Work_Type || "").toString().trim(),
    status: (record.Status || "รอดำเนินการ").toString().trim(),
    recorded_by: (record.Recorded_By || "System").toString().trim(),
    notes: (record.Notes || "").toString().trim()
  };

  var res = supabaseRequest_(
    "patch",
    "/rest/v1/data_log?record_code=eq." + encodeURIComponent(id),
    payload,
    { "Prefer": "return=representation" }
  );

  if (!res.ok) {
    if (isPersonDateDuplicateError_(res)) {
      throw new Error(
        "กำลังพลรายนี้ได้ลงทะเบียนปฏิบัติงานในวันที่ " +
        formatThaiDate(payload.work_date) +
        " แล้ว ไม่สามารถแก้ไขหรือจองงานซ้ำซ้อนในวันเดียวกันได้"
      );
    }
    throw new Error("อัปเดตข้อมูลล้มเหลว (HTTP " + res.status + "): " + ((res.data && res.data.message) || res.text));
  }

  if (!Array.isArray(res.data) || res.data.length === 0) {
    throw new Error("ไม่พบข้อมูลรายการที่ต้องการแก้ไข (ID: " + id + ")");
  }

  return { success: true };
}

/**
 * Update only status
 */
function updateStatus(id, newStatus, editorName) {
  var recordCode = (id || "").toString().trim();
  if (!recordCode) {
    throw new Error("ไม่พบรหัสรายการที่ต้องการอัปเดตสถานะ");
  }

  var res = supabaseRequest_(
    "patch",
    "/rest/v1/data_log?record_code=eq." + encodeURIComponent(recordCode),
    {
      status: (newStatus || "").toString().trim(),
      recorded_by: (editorName || "System").toString().trim()
    },
    { "Prefer": "return=representation" }
  );

  if (!res.ok) {
    if (isPersonDateDuplicateError_(res)) {
      throw new Error("ไม่สามารถเปลี่ยนสถานะได้ เนื่องจากกำลังพลรายนี้มีรายการอื่นที่ยังไม่ยกเลิกในวันเดียวกันแล้ว");
    }
    throw new Error("อัปเดตสถานะล้มเหลว (HTTP " + res.status + "): " + ((res.data && res.data.message) || res.text));
  }

  if (!Array.isArray(res.data) || res.data.length === 0) {
    throw new Error("ไม่พบข้อมูลรายการที่ต้องการอัปเดตสถานะ");
  }

  return { success: true };
}

/**
 * Delete a record
 */
function deleteRecord(id) {
  var recordCode = (id || "").toString().trim();
  if (!recordCode) {
    throw new Error("ไม่พบรหัสรายการที่ต้องการลบ");
  }

  var res = supabaseRequest_(
    "delete",
    "/rest/v1/data_log?record_code=eq." + encodeURIComponent(recordCode),
    null,
    { "Prefer": "return=representation" }
  );

  if (!res.ok) {
    throw new Error("ลบข้อมูลล้มเหลว (HTTP " + res.status + "): " + res.text);
  }

  if (!Array.isArray(res.data) || res.data.length === 0) {
    throw new Error("ไม่พบข้อมูลรายการที่ต้องการลบ");
  }

  return { success: true };
}

// =====================================================================
// PDF Report & Utilities
// =====================================================================

/**
 * Generate PDF Report
 */
function generatePDFReport(filters) {
  var data = getData();

  var filtered = data.filter(function(row) {
    if (filters.startDate && row.Work_Date < filters.startDate) return false;
    if (filters.endDate && row.Work_Date > filters.endDate) return false;
    if (filters.department && row.Department !== filters.department) return false;
    if (filters.workType && row.Work_Type.indexOf(filters.workType) !== 0) return false;
    if (filters.status && row.Status !== filters.status) return false;
    if (filters.name && row.Name.toLowerCase().indexOf(filters.name.toLowerCase()) === -1) return false;
    return true;
  });

  filtered.sort(function(a, b) {
    if (a.Work_Date !== b.Work_Date) {
      return a.Work_Date.localeCompare(b.Work_Date);
    }
    return a.Name.localeCompare(b.Name);
  });

  var html = '<!DOCTYPE html><html><head><meta charset="UTF-8">';
  html += '<style>';
  html += '@import url("https://fonts.googleapis.com/css2?family=Sarabun:wght@300;400;600;700&display=swap");';
  html += 'body { font-family: "Sarabun", sans-serif; font-size: 13px; color: #333; line-height: 1.5; padding: 10px; }';
  html += '.header { text-align: center; margin-bottom: 20px; border-bottom: 2px double #2E4F4F; padding-bottom: 10px; }';
  html += '.header h2 { margin: 0 0 5px 0; color: #2E4F4F; font-size: 18px; }';
  html += '.header p { margin: 5px 0 0 0; color: #555; font-size: 12px; }';
  html += '.meta-info { margin-bottom: 15px; font-size: 12px; background-color: #f7f9f9; padding: 8px; border-left: 4px solid #2E4F4F; }';
  html += 'table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 11px; }';
  html += 'th, td { border: 1px solid #bbb; padding: 6px 8px; text-align: left; }';
  html += 'th { background-color: #2E4F4F; color: #ffffff; font-weight: bold; text-align: center; }';
  html += 'tr:nth-child(even) { background-color: #fcfcfc; }';
  html += '.text-center { text-align: center; }';
  html += '.badge { display: inline-block; padding: 2px 5px; font-size: 9px; font-weight: bold; border-radius: 3px; color: #fff; text-align: center; }';
  html += '.bg-success { background-color: #28a745; }';
  html += '.bg-warning { background-color: #ffc107; color: #212529; }';
  html += '.bg-danger { background-color: #dc3545; }';
  html += '.footer { margin-top: 40px; text-align: right; }';
  html += '.sign-area { margin-top: 30px; display: inline-block; text-align: center; width: 220px; }';
  html += '.sign-line { border-bottom: 1px dotted #333; margin-bottom: 5px; height: 25px; }';
  html += '</style>';
  html += '</head><body>';

  html += '<div class="header">';
  html += '<h2>รายงานการจัดเวรและวันปฏิบัติงานกำลังพล</h2>';
  html += '<h2>กองพลทหารช่าง</h2>';
  html += '<p>พิมพ์ข้อมูล ณ วันที่ ' + formatThaiDate(Utilities.formatDate(new Date(), "GMT+7", "yyyy-MM-dd")) + '</p>';
  html += '</div>';

  html += '<div class="meta-info">';
  var filtersArray = [];
  if (filters.startDate || filters.endDate) {
    var range = "";
    if (filters.startDate) range += "ตั้งแต่วันที่ " + formatThaiDate(filters.startDate);
    if (filters.endDate) range += " ถึงวันที่ " + formatThaiDate(filters.endDate);
    filtersArray.push("<b>ช่วงเวลา:</b> " + range);
  } else {
    filtersArray.push("<b>ช่วงเวลา:</b> ทั้งหมด");
  }
  if (filters.department) filtersArray.push("<b>สังกัด:</b> " + filters.department);
  if (filters.workType) filtersArray.push("<b>ประเภทภารกิจ:</b> " + filters.workType);
  if (filters.status) filtersArray.push("<b>สถานะรายการ:</b> " + filters.status);
  if (filters.name) filtersArray.push("<b>คำค้นหาชื่อ:</b> " + filters.name);
  html += filtersArray.join(" | ");
  html += '</div>';

  html += '<table>';
  html += '<thead>';
  html += '<tr>';
  html += '<th style="width: 5%;">ลำดับ</th>';
  html += '<th style="width: 10%;">รหัสรายการ</th>';
  html += '<th style="width: 25%;">ยศ - ชื่อ - นามสกุล / ตำแหน่ง</th>';
  html += '<th style="width: 15%;">สังกัดหน่วย</th>';
  html += '<th style="width: 15%;">วันที่ปฏิบัติงาน</th>';
  html += '<th style="width: 18%;">ประเภทงาน</th>';
  html += '<th style="width: 12%;">สถานะ</th>';
  html += '</tr>';
  html += '</thead>';
  html += '<tbody>';

  if (filtered.length === 0) {
    html += '<tr><td colspan="7" class="text-center" style="padding: 15px; color: #888;">ไม่พบรายการวันปฏิบัติงานที่ตรงตามเงื่อนไขที่กำหนด</td></tr>';
  } else {
    for (var i = 0; i < filtered.length; i++) {
      var item = filtered[i];
      var badge = '';
      if (item.Status === "อนุมัติแล้ว") {
        badge = '<span class="badge bg-success">อนุมัติแล้ว</span>';
      } else if (item.Status === "รอดำเนินการ") {
        badge = '<span class="badge bg-warning">รอดำเนินการ</span>';
      } else {
        badge = '<span class="badge bg-danger">ยกเลิก</span>';
      }

      html += '<tr>';
      html += '<td class="text-center">' + (i + 1) + '</td>';
      html += '<td class="text-center">' + item.ID + '</td>';
      html += '<td><b>' + item.Name + '</b><br><span style="color:#666; font-size:10px;">' + item.Position + '</span></td>';
      html += '<td>' + item.Department + '</td>';
      html += '<td class="text-center">' + formatThaiDate(item.Work_Date) + '</td>';
      html += '<td>' + item.Work_Type;
      if (item.Notes) {
        html += '<br><span style="color:#666; font-size:10px;">หมายเหตุ: ' + item.Notes + '</span>';
      }
      html += '</td>';
      html += '<td class="text-center">' + badge + '</td>';
      html += '</tr>';
    }
  }

  html += '</tbody>';
  html += '</table>';

  html += '<div style="margin-top: 15px; font-size: 12px; float: left;">';
  html += 'รวมกำลังพลปฏิบัติงานทั้งสิ้น <strong>' + filtered.length + '</strong> นาย/ครั้ง';
  html += '</div>';

  html += '<div class="footer">';
  html += '<div class="sign-area">';
  html += '<p>ผู้เสนอรายงาน</p>';
  html += '<div class="sign-line"></div>';
  html += '<p>(.......................................................)</p>';
  html += '<p>เจ้าหน้าที่กำลังพล กองพลทหารช่าง</p>';
  html += '</div>';
  html += '</div>';

  html += '</body></html>';

  var blob = HtmlService.createHtmlOutput(html).getAs('application/pdf');
  blob.setName("รายงานวันปฏิบัติงานกำลังพล_" + Utilities.formatDate(new Date(), "GMT+7", "yyyyMMdd_HHmmss") + ".pdf");

  var base64 = Utilities.base64Encode(blob.getBytes());
  return "data:application/pdf;base64," + base64;
}

/**
 * Format date string
 */
function formatThaiDate(dateStr) {
  if (!dateStr) return "";
  var parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  var year = parseInt(parts[0], 10) + 543;
  var monthNames = [
    "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
    "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
  ];
  var month = monthNames[parseInt(parts[1], 10) - 1];
  var day = parseInt(parts[2], 10);
  return day + " " + month + " " + year;
}
