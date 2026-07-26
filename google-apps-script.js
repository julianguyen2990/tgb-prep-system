function doPost(e) {
  try {
    // 1. Đọc dữ liệu gửi từ Bot Discord
    var data = JSON.parse(e.postData.contents);
    var action = data.action || "inbound"; // Mặc định là inbound để tương thích ngược
    
    if (action === "inbound") {
      return handleInbound(data);
    } else if (action === "fbm") {
      return handleFbm(data);
    } else if (action === "fba") {
      return handleFba(data);
    } else {
      return ContentService.createTextOutput(JSON.stringify({
        status: "error",
        message: "Hành động không hợp lệ: " + action,
        version: "v4-fbm-fba"
      })).setMimeType(ContentService.MimeType.JSON);
    }
      
  } catch(err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error", 
      message: err.toString(),
      version: "v4-fbm-fba"
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * Xử lý Nhập kho (Inbound)
 */
function handleInbound(data) {
  var tracking = data.tracking;
  var qtyReceived = Number(data.qtyReceived);
  var receiveDate = data.receiveDate || new Date();
  var note = data.note || '';
  
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("Purchasing Sheet");
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error", 
      message: "Không tìm thấy sheet tên là 'Purchasing Sheet'",
      version: "v4-fbm-fba"
    })).setMimeType(ContentService.MimeType.JSON);
  }
  
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error", 
      message: "Sheet Purchasing Sheet chưa có dữ liệu hàng",
      version: "v4-fbm-fba"
    })).setMimeType(ContentService.MimeType.JSON);
  }
  
  // Đọc toàn bộ cột J (Tracking) - nằm ở cột thứ 10
  var trackingValues = sheet.getRange(2, 10, lastRow - 1, 1).getValues(); 
  var foundRowIndex = -1;
  
  // Tìm dòng chứa mã tracking khớp
  var cleanTracking = String(tracking || '').toUpperCase().replace(/\s+/g, '').replace(/[-_]/g, '');
  for (var i = 0; i < trackingValues.length; i++) {
    var rowTrackingClean = String(trackingValues[i][0] || '').toUpperCase().replace(/\s+/g, '').replace(/[-_]/g, '');
    if (rowTrackingClean === cleanTracking) {
      foundRowIndex = i + 2; // +2 vì index bắt đầu từ 0 và dòng bắt đầu từ dòng 2
      break;
    }
  }
  
  // Nếu không tìm thấy mã tracking
  if (foundRowIndex === -1) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error", 
      message: "Không tìm thấy mã Tracking: " + tracking + " trong Purchasing Sheet",
      version: "v4-fbm-fba"
    })).setMimeType(ContentService.MimeType.JSON);
  }
  
  // Đọc mã ASIN ở cột C (cột 3) để cộng dồn kho sau này
  var asin = sheet.getRange(foundRowIndex, 3).getValue();
  
  // Cập nhật các cột tương ứng trên Purchasing Sheet
  sheet.getRange(foundRowIndex, 11).setValue(qtyReceived); // Cột K (Qty Received) - Cột 11
  
  // Format ngày thành dd/MM/yyyy
  var formattedDate = Utilities.formatDate(new Date(receiveDate), Session.getScriptTimeZone(), "dd/MM/yyyy");
  sheet.getRange(foundRowIndex, 13).setValue(formattedDate); // Cột M (Receive Date) - Cột 13
  
  sheet.getRange(foundRowIndex, 15).setValue("đã nhập kho"); // Cột O (Trạng thái - Status) - Cột 15
  
  if (note) {
    sheet.getRange(foundRowIndex, 14).setValue(note); // Cột N (Ghi chú - Note) - Cột 14
  }

  // Đối chiếu số lượng đặt (Qty Ordered - Cột H/Cột 8) với số lượng thực nhận (K/Cột 11)
  var qtyOrdered = Number(sheet.getRange(foundRowIndex, 8).getValue() || 0);
  var isMismatch = (qtyOrdered !== qtyReceived);
  var lastCol = sheet.getLastColumn() || 15;

  if (isMismatch) {
    // Bôi màu đỏ nhạt dòng bị lệch để cảnh báo (từ cột A đến cột cuối cùng)
    sheet.getRange(foundRowIndex, 1, 1, lastCol).setBackground("#FFC7CE");
  } else {
    // Nếu khớp (hoặc được cập nhật lại khớp), xóa màu bôi đỏ
    sheet.getRange(foundRowIndex, 1, 1, lastCol).setBackground(null);
  }
  
  // CỘNG DỒN VÀO SHEET STOCK
  var stockUpdated = false;
  if (asin) {
    stockUpdated = updateStock(asin, qtyReceived, "inbound");
  }
  
  return ContentService.createTextOutput(JSON.stringify({
    status: "success", 
    message: "Cập nhật thành công dòng " + foundRowIndex + (stockUpdated ? " và cộng dồn tồn kho." : " nhưng không tìm thấy ASIN " + asin + " trong sheet Stock để cộng dồn."),
    row: foundRowIndex,
    isMismatch: isMismatch,
    qtyOrdered: qtyOrdered,
    qtyReceived: qtyReceived,
    stockUpdated: stockUpdated,
    version: "v4-fbm-fba"
  })).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Xử lý đơn xuất lẻ FBM (BM)
 */
function handleFbm(data) {
  var asin = data.asin;
  var sku = data.sku || asin;
  var qty = Number(data.qty || 1);
  var tracking = data.tracking || '';
  var note = data.note || '';
  var dateStr = data.date || new Date();
  
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("FBM Tracking");
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Không tìm thấy sheet 'FBM Tracking'",
      version: "v4-fbm-fba"
    })).setMimeType(ContentService.MimeType.JSON);
  }
  
  var formattedDate = Utilities.formatDate(new Date(dateStr), Session.getScriptTimeZone(), "dd/MM/yyyy");
  var description = lookupDescription(asin);
  
  // Tính STT dòng tiếp theo (Dòng tiêu đề ở dòng 2, dữ liệu từ dòng 3)
  var nextRow = sheet.getLastRow() + 1;
  var stt = nextRow - 2;
  if (stt < 1) stt = 1;
  
  // Ghi vào FBM Tracking
  // Cột: A: STT, B: Date, C: ASIN, D: SKU, E: Mô tả, F: SL gửi, G: Trạng thái, H: Tracking, I: Note
  sheet.appendRow([
    stt,
    formattedDate,
    asin,
    sku,
    description,
    qty,
    "Đã gửi",
    tracking,
    note
  ]);
  
  // TRỪ DỒN VÀO SHEET STOCK
  var stockUpdated = updateStock(asin, qty, "outbound");
  
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: "Ghi nhận đơn FBM thành công" + (stockUpdated ? " và trừ tồn kho." : " nhưng không tìm thấy ASIN " + asin + " trong sheet Stock để trừ tồn kho."),
    stockUpdated: stockUpdated,
    version: "v4-fbm-fba"
  })).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Xử lý xuất hàng lô FBA
 */
function handleFba(data) {
  var tracking = data.tracking || ''; // FBA Shipment ID
  var boxes = Number(data.boxes || 1);
  var weight = data.weight || '';
  var note = data.note || '';
  var dateStr = data.date || new Date();
  var items = data.items || []; // Array of { asin, qty }
  
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("FBA Tracking");
  if (!sheet) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "Không tìm thấy sheet 'FBA Tracking'",
      version: "v4-fbm-fba"
    })).setMimeType(ContentService.MimeType.JSON);
  }
  
  var formattedDate = Utilities.formatDate(new Date(dateStr), Session.getScriptTimeZone(), "dd/MM/yyyy");
  var updatedAsins = [];
  var failedAsins = [];
  
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var asin = item.asin;
    var qty = Number(item.qty || 0);
    var description = lookupDescription(asin);
    
    // Ghi vào FBA Tracking
    // Cột: A: Date, B: Thùng, C: Weight, D: ASIN, E: Mô tả, F: SL gửi, G: Trạng thái, H: Tracking, I: Note
    sheet.appendRow([
      formattedDate,
      boxes,
      weight,
      asin,
      description,
      qty,
      "Đã gửi",
      tracking,
      note
    ]);
    
    // TRỪ DỒN VÀO SHEET STOCK
    var stockUpdated = updateStock(asin, qty, "outbound");
    if (stockUpdated) {
      updatedAsins.push(asin);
    } else {
      failedAsins.push(asin);
    }
  }
  
  var msg = "Ghi nhận đơn FBA thành công cho " + items.length + " sản phẩm.";
  if (failedAsins.length > 0) {
    msg += " Không tìm thấy ASIN trong Stock: " + failedAsins.join(", ");
  }
  
  return ContentService.createTextOutput(JSON.stringify({
    status: "success",
    message: msg,
    updatedAsins: updatedAsins,
    failedAsins: failedAsins,
    version: "v4-fbm-fba"
  })).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Hàm phụ trợ: Cộng/Trừ tồn kho trong sheet "Stock"
 */
function updateStock(asin, qtyChange, type) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("Stock");
  if (!sheet) return false;
  
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  
  // Cột C (ASIN/SKU) - cột thứ 3
  var asinValues = sheet.getRange(2, 3, lastRow - 1, 1).getValues(); 
  var foundRowIndex = -1;
  var cleanAsin = String(asin || '').toUpperCase().trim();
  
  for (var i = 0; i < asinValues.length; i++) {
    if (String(asinValues[i][0] || '').toUpperCase().trim() === cleanAsin) {
      foundRowIndex = i + 2;
      break;
    }
  }
  
  if (foundRowIndex === -1) {
    return false;
  }
  
  var today = new Date();
  var formattedDate = Utilities.formatDate(today, Session.getScriptTimeZone(), "dd/MM/yyyy");
  
  // Cập nhật các cột ngày
  sheet.getRange(foundRowIndex, 1).setValue(formattedDate); // Cột A: Date
  sheet.getRange(foundRowIndex, 4).setValue(formattedDate); // Cột D: Ngày cập nhật số lượng
  
  if (type === "inbound") {
    // Cột E (cột thứ 5): Số lượng hàng nhận được
    var currentVal = Number(sheet.getRange(foundRowIndex, 5).getValue() || 0);
    sheet.getRange(foundRowIndex, 5).setValue(currentVal + qtyChange);
  } else if (type === "outbound") {
    // Cột F (cột thứ 6): Số lượng hàng đã ship đi
    var currentVal = Number(sheet.getRange(foundRowIndex, 6).getValue() || 0);
    sheet.getRange(foundRowIndex, 6).setValue(currentVal + qtyChange);
  }
  
  return true;
}

/**
 * Hàm phụ trợ: Tra cứu mô tả từ sheet "Asin List"
 */
function lookupDescription(asin) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("Asin List");
  if (!sheet) return "";
  
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return "";
  
  // Cột A: ASIN, Cột B: Description
  var data = sheet.getRange(2, 1, lastRow - 1, 2).getValues(); 
  var cleanAsin = String(asin || '').toUpperCase().trim();
  
  for (var i = 0; i < data.length; i++) {
    if (String(data[i][0] || '').toUpperCase().trim() === cleanAsin) {
      return data[i][1] || "";
    }
  }
  return "";
}
