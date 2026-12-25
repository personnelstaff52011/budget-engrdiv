/**
 * Web Application - ระบบวันปฏิบัติงานกำลังพล กองพลทหารช่าง
 * Backend script (Code.gs)
 */

// CONFIGURATION FOR STANDALONE SCRIPT (IF APPLICABLE)
// หากท่านใช้งานเป็นแบบ Standalone Script (สคริปต์ที่ไม่ได้สร้างมาจากภายใน Google Sheets)
// กรุณานำ ID ของ Google Sheets (คัดลอกจาก URL ของชีต เช่น https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit) มากรอกในเครื่องหมายคำพูดด้านล่างนี้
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
 * Helper to get the active spreadsheet, supporting both bound and standalone scripts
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
    throw new Error("ไม่สามารถเชื่อมต่อ Google Sheets ได้: กรุณาใช้งานเว็บแอปจากเมนูของ Google Sheets (ส่วนขยาย -> Apps Script) หรือนำ ID ของชีตมาใส่ในตัวแปร SPREADSHEET_ID ที่ด้านบนสุดของสคริปต์ Code.gs");
  }
  
  return ss;
}

/**
 * Initialize Spreadsheet Database
 * Checks if sheets exist. If not, or if they are empty, creates them with headers and sample data.
 */
function initDatabase() {
  var ss = getActiveSS();
  
  // 1. Setup Data_Log Sheet
  var sheet = ss.getSheetByName("Data_Log");
  if (!sheet || sheet.getLastRow() === 0) {
    if (!sheet) {
      sheet = ss.insertSheet("Data_Log");
    } else {
      sheet.clear();
    }
    
    var headers = [
      "ID", 
      "Timestamp", 
      "Name", 
      "Position", 
      "Department", 
      "Work_Date", 
      "Work_Type", 
      "Status", 
      "Recorded_By",
      "Notes"
    ];
    sheet.appendRow(headers);
    
    var headerRange = sheet.getRange("A1:J1");
    headerRange.setFontWeight("bold")
               .setBackground("#2E4F4F")
               .setFontColor("#FFFFFF")
               .setHorizontalAlignment("center");
               
    sheet.setFrozenRows(1);
    
    var todayStr = Utilities.formatDate(new Date(), "GMT+7", "yyyy-MM-dd");
    var tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    var tomorrowStr = Utilities.formatDate(tomorrow, "GMT+7", "yyyy-MM-dd");
    var nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 3);
    var nextWeekStr = Utilities.formatDate(nextWeek, "GMT+7", "yyyy-MM-dd");
    
    var sampleData = [
      ["WK-0001", new Date(), "จ.ส.อ. สมเกียรติ รักดี", "เสมียนกองร้อย", "กองร้อยช่างบริการ", todayStr, "เวรรักษาการณ์ - เสมียนเวร", "อนุมัติแล้ว", "System", ""],
      ["WK-0002", new Date(), "ส.อ. วิชัย ใจซื่อ", "ช่างซ่อมยานยนต์", "กองร้อยช่างบริการ", todayStr, "งานช่าง/ซ่อมบำรุง", "รอดำเนินการ", "จ.ส.อ. สมเกียรติ รักดี", ""],
      ["WK-0003", new Date(), "ร.อ. สมชาย เข็มแข็ง", "ผู้บังคับกองร้อย", "กองบังคับการ", tomorrowStr, "ราชการ", "อนุมัติแล้ว", "ร.อ. สมชาย เข็มแข็ง", "ช่วยราชการ บก.พล.พัฒนา 1"],
      ["WK-0004", new Date(), "จ.ส.อ. สมเกียรติ รักดี", "เสมียนกองร้อย", "กองร้อยช่างบริการ", nextWeekStr, "ธุรการ", "รอดำเนินการ", "จ.ส.อ. สมเกียรติ รักดี", "พิมพ์เอกสารคำสั่งเวร"]
    ];
    
    for(var i=0; i<sampleData.length; i++) {
      sheet.appendRow(sampleData[i]);
    }
    sheet.autoResizeColumns(1, 10);
  }

  // 2. Setup Personnel_Master Sheet
  var pSheet = ss.getSheetByName("Personnel_Master");
  if (!pSheet || pSheet.getLastRow() === 0) {
    if (!pSheet) {
      pSheet = ss.insertSheet("Personnel_Master");
    } else {
      pSheet.clear();
    }
    
    var pHeaders = ["Name", "Position", "Department"];
    pSheet.appendRow(pHeaders);
    
    var pHeaderRange = pSheet.getRange("A1:C1");
    pHeaderRange.setFontWeight("bold")
                .setBackground("#2E4F4F")
                .setFontColor("#FFFFFF")
                .setHorizontalAlignment("center");
                
    pSheet.setFrozenRows(1);
    
    var samplePersonnel = [
      ["จ.ส.อ. สมเกียรติ รักดี", "เสมียนกองร้อย", "กองร้อยช่างบริการ"],
      ["ส.อ. วิชัย ใจซื่อ", "ช่างซ่อมยานยนต์", "กองร้อยช่างบริการ"],
      ["ร.อ. สมชาย เข็มแข็ง", "ผู้บังคับกองร้อย", "กองบังคับการ"],
      ["พล.ต. สุรศักดิ์ มีชัย", "ผู้บัญชาการ", "กองบังคับการ"],
      ["จ.ส.อ. สมบูรณ์ พูนสุข", "ช่างก่อสร้าง", "กองร้อยช่างก่อสร้าง"],
      ["ส.ท. รักชาติ ยิ่งชีพ", "ช่างสำรวจ", "กองร้อยช่างก่อสร้าง"],
      ["จ.ส.ต. ปัญญา ไวว่อง", "พลขับ", "กองร้อยช่างสนับสนุนการรบ"],
      ["ส.ต. ขยัน เพียรทำ", "ช่างสะพาน", "กองร้อยช่างสะพาน"],
      ["ส.อ. มานะ พยายาม", "เสมียนการเงิน", "กองบังคับการ"],
      ["จ.ส.ท. สุรเดช นามสมมติ", "ช่างวิทยุ", "กองร้อยช่างสนับสนุนการรบ"]
    ];
    
    for (var i = 0; i < samplePersonnel.length; i++) {
      pSheet.appendRow(samplePersonnel[i]);
    }
    pSheet.autoResizeColumns(1, 3);
  }

  // 3. Setup Users_Credentials Sheet
  var uSheet = ss.getSheetByName("Users_Credentials");
  if (!uSheet || uSheet.getLastRow() === 0) {
    if (!uSheet) {
      uSheet = ss.insertSheet("Users_Credentials");
    } else {
      uSheet.clear();
    }
    
    var uHeaders = ["Username", "Password", "Name", "Role", "Position", "Department"];
    uSheet.appendRow(uHeaders);
    
    var uHeaderRange = uSheet.getRange("A1:F1");
    uHeaderRange.setFontWeight("bold")
                .setBackground("#2E4F4F")
                .setFontColor("#FFFFFF")
                .setHorizontalAlignment("center");
                
    uSheet.setFrozenRows(1);
    
    var sampleUsers = [
      ["admin", "admin1234", "ร.อ. สมชาย เข็มแข็ง", "admin", "ผู้บังคับกองร้อย", "กองบังคับการ"],
      ["user", "user1234", "จ.ส.อ. สมเกียรติ รักดี", "user", "เสมียนกองร้อย", "กองร้อยช่างบริการ"]
    ];
    
    for (var i = 0; i < sampleUsers.length; i++) {
      uSheet.appendRow(sampleUsers[i]);
    }
    uSheet.autoResizeColumns(1, 6);
  }
  
  return sheet;
}

/**
 * Authenticate user credentials
 */
function authenticateUser(username, password) {
  try {
    initDatabase(); // Ensure sheets are set up
    var ss = getActiveSS();
    var uSheet = ss.getSheetByName("Users_Credentials");
    var values = uSheet.getDataRange().getValues();
    
    var targetUser = null;
    for (var i = 1; i < values.length; i++) {
      if (values[i][0].toString().trim().toLowerCase() === username.trim().toLowerCase() && 
          values[i][1].toString().trim() === password.trim()) {
        targetUser = {
          Username: values[i][0],
          Name: values[i][2],
          Role: values[i][3],
          Position: values[i][4],
          Department: values[i][5]
        };
        break;
      }
    }
    
    if (targetUser === null) {
      return { success: false, message: "ชื่อผู้ใช้งาน หรือ รหัสผ่าน ไม่ถูกต้อง" };
    }
    
    return { success: true, user: targetUser };
  } catch (e) {
    return { success: false, message: e.message || "ไม่สามารถเชื่อมต่อฐานข้อมูลได้" };
  }
}

/**
 * Fetch all personnel records
 */
function getPersonnelList() {
  initDatabase();
  var ss = getActiveSS();
  var pSheet = ss.getSheetByName("Personnel_Master");
  var values = pSheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  
  var list = [];
  for (var i = 1; i < values.length; i++) {
    list.push({
      Name: values[i][0],
      Position: values[i][1],
      Department: values[i][2]
    });
  }
  return list;
}

/**
 * Fetch all records
 */
function getData() {
  var sheet = initDatabase();
  var values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  
  var headers = values[0];
  if (headers.length < 10 || headers[9] !== "Notes") {
    sheet.getRange(1, 10).setValue("Notes");
    values = sheet.getDataRange().getValues();
    headers = values[0];
  }
  var list = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      var val = row[j];
      if (val instanceof Date) {
        if (headers[j] === "Timestamp") {
          obj[headers[j]] = Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd HH:mm:ss");
        } else {
          obj[headers[j]] = Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd");
        }
      } else {
        obj[headers[j]] = val;
      }
    }
    obj["rowIndex"] = i + 1;
    list.push(obj);
  }
  return list;
}

/**
 * Save new record
 */
function saveRecord(record) {
  var sheet = initDatabase();
  var data = getData();
  
  var isDuplicate = data.some(function(row) {
    return row.Name.trim().toLowerCase() === record.Name.trim().toLowerCase() && 
           row.Work_Date === record.Work_Date && 
           row.Status !== "ยกเลิก";
  });
  
  if (isDuplicate) {
    throw new Error("กำลังพลรายนี้ได้ลงทะเบียนปฏิบัติงานในวันที่ " + formatThaiDate(record.Work_Date) + " แล้ว ไม่สามารถบันทึกงานซ้ำซ้อนในวันเดียวกันได้");
  }
  
  var nextIdNum = 1;
  if (data.length > 0) {
    var idNumbers = data.map(function(r) { 
      var numericPart = parseInt(r.ID.replace("WK-", ""), 10);
      return isNaN(numericPart) ? 0 : numericPart;
    });
    nextIdNum = Math.max.apply(null, idNumbers) + 1;
  }
  var idStr = "WK-" + String(nextIdNum).padStart(4, '0');
  
  var timestamp = new Date();
  
  sheet.appendRow([
    idStr,
    timestamp,
    record.Name,
    record.Position,
    record.Department,
    record.Work_Date,
    record.Work_Type,
    record.Status || "รอดำเนินการ",
    record.Recorded_By,
    record.Notes || ""
  ]);
  
  return { success: true, id: idStr };
}

/**
 * Save multiple records
 */
function saveBulkRecords(records) {
  var sheet = initDatabase();
  var data = getData();
  var newRows = [];
  var savedIds = [];
  var skipped = [];
  
  var nextIdNum = 1;
  if (data.length > 0) {
    var idNumbers = data.map(function(r) { 
      var numericPart = parseInt(r.ID.replace("WK-", ""), 10);
      return isNaN(numericPart) ? 0 : numericPart;
    });
    nextIdNum = Math.max.apply(null, idNumbers) + 1;
  }
  
  for (var i = 0; i < records.length; i++) {
    var record = records[i];
    
    var isDuplicate = data.some(function(row) {
      return row.Name.trim().toLowerCase() === record.Name.trim().toLowerCase() && 
             row.Work_Date === record.Work_Date && 
             row.Status !== "ยกเลิก";
    });
    
    var isDuplicateInBatch = newRows.some(function(row) {
      return row[2].trim().toLowerCase() === record.Name.trim().toLowerCase() && 
             row[5] === record.Work_Date;
    });
    
    if (isDuplicate || isDuplicateInBatch) {
      skipped.push(record.Name + " (" + formatThaiDate(record.Work_Date) + ")");
      continue;
    }
    
    var idStr = "WK-" + String(nextIdNum).padStart(4, '0');
    var timestamp = new Date();
    
    newRows.push([
      idStr,
      timestamp,
      record.Name,
      record.Position,
      record.Department,
      record.Work_Date,
      record.Work_Type || "เวรรักษาการณ์",
      record.Status || "อนุมัติแล้ว",
      record.Recorded_By,
      record.Notes || ""
    ]);
    
    savedIds.push(idStr);
    nextIdNum++;
  }
  
  for (var j = 0; j < newRows.length; j++) {
    sheet.appendRow(newRows[j]);
  }
  
  return {
    success: true,
    insertedCount: newRows.length,
    skippedCount: skipped.length,
    skippedList: skipped,
    ids: savedIds
  };
}

/**
 * Update whole record
 */
function updateRecord(record) {
  var sheet = initDatabase();
  var data = getData();
  var targetRow = -1;
  
  for(var i=0; i<data.length; i++) {
    if(data[i].ID === record.ID) {
      targetRow = data[i].rowIndex;
      break;
    }
  }
  
  if(targetRow === -1) {
    throw new Error("ไม่พบข้อมูลรายการที่ต้องการแก้ไข (ID: " + record.ID + ")");
  }
  
  var isDuplicate = data.some(function(row) {
    return row.ID !== record.ID &&
           row.Name.trim().toLowerCase() === record.Name.trim().toLowerCase() && 
           row.Work_Date === record.Work_Date && 
           row.Status !== "ยกเลิก";
  });
  
  if (isDuplicate) {
    throw new Error("กำลังพลรายนี้ได้ลงทะเบียนปฏิบัติงานในวันที่ " + formatThaiDate(record.Work_Date) + " แล้ว ไม่สามารถแก้ไขหรือจองงานซ้ำซ้อนในวันเดียวกันได้");
  }
  
  sheet.getRange(targetRow, 3).setValue(record.Name);
  sheet.getRange(targetRow, 4).setValue(record.Position);
  sheet.getRange(targetRow, 5).setValue(record.Department);
  sheet.getRange(targetRow, 6).setValue(record.Work_Date);
  sheet.getRange(targetRow, 7).setValue(record.Work_Type);
  sheet.getRange(targetRow, 8).setValue(record.Status);
  sheet.getRange(targetRow, 9).setValue(record.Recorded_By);
  sheet.getRange(targetRow, 10).setValue(record.Notes || "");
  
  return { success: true };
}

/**
 * Update only status
 */
function updateStatus(id, newStatus, editorName) {
  var sheet = initDatabase();
  var data = getData();
  var targetRow = -1;
  
  for(var i=0; i<data.length; i++) {
    if(data[i].ID === id) {
      targetRow = data[i].rowIndex;
      break;
    }
  }
  
  if(targetRow === -1) {
    throw new Error("ไม่พบข้อมูลรายการที่ต้องการอัปเดตสถานะ");
  }
  
  sheet.getRange(targetRow, 8).setValue(newStatus);
  sheet.getRange(targetRow, 9).setValue(editorName);
  
  return { success: true };
}

/**
 * Delete a record
 */
function deleteRecord(id) {
  var sheet = initDatabase();
  var data = getData();
  var targetRow = -1;
  
  for(var i=0; i<data.length; i++) {
    if(data[i].ID === id) {
      targetRow = data[i].rowIndex;
      break;
    }
  }
  
  if(targetRow === -1) {
    throw new Error("ไม่พบข้อมูลรายการที่ต้องการลบ");
  }
  
  sheet.deleteRow(targetRow);
  return { success: true };
}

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
