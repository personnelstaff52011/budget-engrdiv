/**
 * ซิงก์ข้อมูลจาก Google Sheets -> Supabase ผ่าน REST API โดยตรง (ไม่ต้องคัดลอก SQL)
 * วิธีใช้:
 *   1. ตั้งค่า SUPABASE_URL และ SUPABASE_SERVICE_ROLE_KEY ใน Project Settings -> Script Properties
 *   2. เลือกฟังก์ชัน syncSheetsToSupabase แล้วกด Run ใน Apps Script Editor
 *   3. ใช้ซ้ำได้ปลอดภัย ระบบจะข้ามแถวที่มีอยู่แล้วใน Supabase อัตโนมัติ
 */

function syncSheetsToSupabase() {
  getSupabaseConfig_(); // ตรวจสอบว่าตั้งค่า Script Properties ครบแล้ว
  var ss = getActiveSS();
  var CHUNK_SIZE = 200;

  // -------------------------------------------------------------------
  // 1. ซิงก์ personnel_master
  // -------------------------------------------------------------------
  var existingPersonnel = supabaseFetchAll_("/rest/v1/personnel_master?select=name");
  var personnelSet = {};
  for (var i = 0; i < existingPersonnel.length; i++) {
    personnelSet[normalizeName_(existingPersonnel[i].name)] = true;
  }

  var pSheet = ss.getSheetByName("Personnel_Master");
  var pToInsert = [];
  var pSkipped = 0;
  if (pSheet && pSheet.getLastRow() > 1) {
    var pRows = pSheet.getDataRange().getValues();
    for (var p = 1; p < pRows.length; p++) {
      var pName = syncCleanText_(pRows[p][0]);
      if (!pName) continue;
      var pKey = normalizeName_(pName);
      if (personnelSet[pKey]) {
        pSkipped++;
        continue;
      }
      personnelSet[pKey] = true;
      pToInsert.push({
        name: pName,
        position: syncCleanText_(pRows[p][1]),
        department: syncCleanText_(pRows[p][2])
      });
    }
  }
  var pInserted = syncPostChunks_("/rest/v1/personnel_master", pToInsert, CHUNK_SIZE);
  Logger.log("personnel_master -> เพิ่มใหม่ " + pInserted + " แถว | ข้าม(มีอยู่แล้ว) " + pSkipped + " แถว");

  // -------------------------------------------------------------------
  // 2. ซิงก์ data_log
  // -------------------------------------------------------------------
  var existingLogs = supabaseFetchAll_("/rest/v1/data_log?select=record_code,name,work_date,status");
  var codeSet = {};
  var activePersonDateSet = {};
  for (var j = 0; j < existingLogs.length; j++) {
    var log = existingLogs[j];
    if (log.record_code) codeSet[log.record_code.toString().trim()] = true;
    if (log.status !== "ยกเลิก") {
      activePersonDateSet[normalizeName_(log.name) + "|" + log.work_date] = true;
    }
  }

  var dSheet = ss.getSheetByName("Data_Log");
  var dWithCode = [];
  var dWithoutCode = [];
  var dSkippedDup = 0;
  var dSkippedInvalid = 0;

  if (dSheet && dSheet.getLastRow() > 1) {
    var dRows = dSheet.getDataRange().getValues();
    for (var k = 1; k < dRows.length; k++) {
      var r = dRows[k];
      var code = syncCleanText_(r[0]);
      var name = syncCleanText_(r[2]);
      var workDate = syncFormatDate_(r[5]);

      if (!name || !workDate) {
        if (name || workDate) dSkippedInvalid++;
        continue;
      }

      var status = syncCleanText_(r[7]);
      if (status !== "รอดำเนินการ" && status !== "อนุมัติแล้ว" && status !== "ยกเลิก") {
        status = "รอดำเนินการ";
      }

      var activeKey = normalizeName_(name) + "|" + workDate;
      if ((code && codeSet[code]) || (status !== "ยกเลิก" && activePersonDateSet[activeKey])) {
        dSkippedDup++;
        continue;
      }

      if (code) codeSet[code] = true;
      if (status !== "ยกเลิก") activePersonDateSet[activeKey] = true;

      var createdAt = syncFormatTimestamptz_(r[1]) ||
        Utilities.formatDate(new Date(), "GMT+7", "yyyy-MM-dd'T'HH:mm:ss+07:00");

      var payload = {
        created_at: createdAt,
        name: name,
        position: syncCleanText_(r[3]),
        department: syncCleanText_(r[4]),
        work_date: workDate,
        work_type: syncCleanText_(r[6]),
        status: status,
        recorded_by: syncCleanText_(r[8]) || "System",
        notes: syncCleanText_(r[9])
      };

      if (code) {
        payload.record_code = code;
        dWithCode.push(payload);
      } else {
        dWithoutCode.push(payload);
      }
    }
  }

  var r1 = syncPostChunksDetailed_("/rest/v1/data_log", dWithCode, CHUNK_SIZE);
  var r2 = syncPostChunksDetailed_("/rest/v1/data_log", dWithoutCode, CHUNK_SIZE);
  Logger.log(
    "data_log -> เพิ่มใหม่ " + (r1.inserted + r2.inserted) +
    " แถว | ข้าม(ซ้ำ) " + (dSkippedDup + r1.duplicates + r2.duplicates) +
    " แถว | ข้าม(ข้อมูลไม่ครบ) " + dSkippedInvalid + " แถว"
  );

  // -------------------------------------------------------------------
  // 3. ซิงก์ users_credentials (ถ้ามี RPC import_users_batch อยู่)
  // -------------------------------------------------------------------
  var uSheet = ss.getSheetByName("Users_Credentials");
  var uItems = [];
  if (uSheet && uSheet.getLastRow() > 1) {
    var uRows = uSheet.getDataRange().getValues();
    for (var u = 1; u < uRows.length; u++) {
      var uname = syncCleanText_(uRows[u][0]);
      var pass = syncCleanText_(uRows[u][1]);
      if (!uname || !pass) continue;
      uItems.push({
        username: uname,
        password: pass,
        name: syncCleanText_(uRows[u][2]),
        role: syncCleanText_(uRows[u][3]).toLowerCase() === "admin" ? "admin" : "user",
        position: syncCleanText_(uRows[u][4]),
        department: syncCleanText_(uRows[u][5])
      });
    }
  }
  if (uItems.length > 0) {
    var uRes = supabaseRequest_("post", "/rest/v1/rpc/import_users_batch", { p_rows: uItems });
    if (uRes.ok) {
      Logger.log("users_credentials -> เพิ่มใหม่ " + uRes.data + " แถว (เข้ารหัส bcrypt แล้ว)");
    } else if (uRes.status === 404) {
      Logger.log(
        "users_credentials -> ข้ามอัตโนมัติ (ไม่พบ RPC import_users_batch) " +
        "หากต้องการย้ายผู้ใช้จริงให้สร้าง RPC import_users_batch ก่อน หรือเพิ่มใน Supabase เพื่อเข้ารหัส bcrypt"
      );
    } else {
      Logger.log("users_credentials -> ล้มเหลว (HTTP " + uRes.status + "): " + uRes.text);
    }
  }

  // -------------------------------------------------------------------
  // 4. รีเซ็ต sequence data_log_code_seq (ถ้ามี RPC reset_data_log_seq อยู่)
  // -------------------------------------------------------------------
  var seqRes = supabaseRequest_("post", "/rest/v1/rpc/reset_data_log_seq", {});
  if (seqRes.ok) {
    Logger.log("reset_data_log_seq -> รหัสถัดไปเริ่มที่ " + seqRes.data);
  } else if (seqRes.status === 404) {
    Logger.log("หมายเหตุ: ไม่พบ RPC reset_data_log_seq — แนะนำให้รัน setval ใน SQL Editor 1 ครั้งหลังนำเข้า เพื่อให้รหัส WK- ถัดไปไม่ชน");
  }

  Logger.log("ซิงก์ข้อมูลเสร็จสมบูรณ์!");
}

/**
 * ทดสอบการเชื่อมต่อ Supabase อย่างรวดเร็ว
 */
function testSupabaseConnection() {
  var p = supabaseFetchAll_("/rest/v1/personnel_master?select=name");
  var d = supabaseFetchAll_("/rest/v1/data_log?select=record_code");
  Logger.log("เชื่อมต่อ Supabase สำเร็จ! personnel_master=" + p.length + " แถว, data_log=" + d.length + " แถว");
}

function syncPostChunks_(path, items, chunkSize) {
  return syncPostChunksDetailed_(path, items, chunkSize).inserted;
}

function syncPostChunksDetailed_(path, items, chunkSize) {
  var inserted = 0;
  var duplicates = 0;

  for (var i = 0; i < items.length; i += chunkSize) {
    var chunk = items.slice(i, i + chunkSize);
    var res = supabaseRequest_("post", path, chunk, { "Prefer": "return=minimal" });

    if (res.ok) {
      inserted += chunk.length;
      Logger.log(path + " [" + (i + 1) + "-" + (i + chunk.length) + "/" + items.length + "] สำเร็จ");
    } else if (isDuplicateError_(res)) {
      // หากมีแถวชนกันใน chunk เดียว ให้ส่งทีละแถวเพื่อข้ามเฉพาะแถวที่ซ้ำ
      for (var j = 0; j < chunk.length; j++) {
        var single = supabaseRequest_("post", path, chunk[j], { "Prefer": "return=minimal" });
        if (single.ok) {
          inserted++;
        } else if (isDuplicateError_(single)) {
          duplicates++;
        } else {
          throw new Error("POST " + path + " ล้มเหลว (HTTP " + single.status + "): " + single.text);
        }
      }
      Logger.log(path + " [" + (i + 1) + "-" + (i + chunk.length) + "/" + items.length + "] เสร็จ (ข้ามแถวซ้ำบางส่วน)");
    } else {
      throw new Error("POST " + path + " ล้มเหลว (HTTP " + res.status + "): " + res.text);
    }
  }

  return { inserted: inserted, duplicates: duplicates };
}

function syncCleanText_(val) {
  if (val === null || val === undefined) return "";
  return val.toString().trim();
}

function syncFormatTimestamptz_(val) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd'T'HH:mm:ss+07:00");
  }
  return "";
}

function syncFormatDate_(val) {
  if (!val) return "";
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd");
  }
  var s = syncCleanText_(val);
  var mIso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (mIso) {
    var y = parseInt(mIso[1], 10);
    if (y > 2400) y -= 543;
    return y + "-" + String(mIso[2]).padStart(2, "0") + "-" + String(mIso[3]).padStart(2, "0");
  }
  var mTh = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (mTh) {
    var y2 = parseInt(mTh[3], 10);
    if (y2 > 2400) y2 -= 543;
    return y2 + "-" + String(mTh[2]).padStart(2, "0") + "-" + String(mTh[1]).padStart(2, "0");
  }
  return s;
}
