const { Client, GatewayIntentBits } = require('discord.js');
const fetch = require('node-fetch'); // Cần dùng node-fetch để gọi API Web App
const { GoogleGenerativeAI } = require('@google/generative-ai');
const config = require('./config');
const fs = require('fs');
const path = require('path');

// Cấu hình Gemini AI nếu có API Key
let genAI = null;
if (config.GEMINI_API_KEY && config.GEMINI_API_KEY !== 'DIEN_GEMINI_API_KEY_VAO_DAY' && config.GEMINI_API_KEY.trim() !== '') {
  genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// Hàm tải ảnh từ Discord và chuyển thành định dạng inlineData cho Gemini
async function urlToGenerativePart(url) {
  const response = await fetch(url);
  const buffer = await response.buffer();
  return {
    inlineData: {
      data: buffer.toString("base64"),
      mimeType: response.headers.get("content-type") || "image/jpeg"
    },
  };
}

// Hàm tải ảnh từ Discord về thư mục local public/uploads làm receipt
async function downloadFile(url, fileName) {
  try {
    const destPath = path.join(__dirname, 'public', 'uploads', fileName);
    
    // Đảm bảo thư mục public/uploads tồn tại
    const dir = path.dirname(destPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    const response = await fetch(url);
    const buffer = await response.buffer();
    fs.writeFileSync(destPath, buffer);
    return `/uploads/${fileName}`;
  } catch (err) {
    console.error('❌ Lỗi tải file đính kèm:', err);
    return '';
  }
}

// 1. Hàm xử lý ảnh nhãn Inbound bằng Gemini AI
async function extractInboundInfoWithGemini(imageUrl, textContent) {
  if (!genAI) throw new Error("Chưa cấu hình GEMINI_API_KEY.");

  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const imagePart = await urlToGenerativePart(imageUrl);

  const prompt = `
Analyze the attached shipping label image and the message text below.
Extract the following information:
1. tracking: The main tracking number, package identifier, or barcode value from the shipping label image. Remove any spaces or extra formatting characters (like dashes) and return only the raw alphanumeric string.
2. qtyReceived: The quantity received, parsed from the message text. If not mentioned or not clear, default to 0. Look for numbers next to keywords like "quantity", "qty", "pcs", "số lượng".
3. note: Any notes or comments from the message text (e.g., "móp nhẹ", "hỏng hộp").

Message text: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_number_or_NOT_FOUND",
  "qtyReceived": number_or_0,
  "note": "extracted_note_or_empty_string"
}
Do not include any markdown formatting (like \`\`\`json) or extra text. Return only the raw JSON.
`;

  console.log("🤖 Đang gửi ảnh và text cho Gemini AI phân tích Inbound...");
  const result = await model.generateContent([prompt, imagePart]);
  const responseText = result.response.text().trim();
  console.log(`🤖 Gemini Inbound phản hồi:\n${responseText}`);
  
  let cleanJson = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
  return JSON.parse(cleanJson);
}

// 2. Hàm xử lý ảnh nhãn FBM bằng Gemini
async function extractFbmInfoWithGemini(imageUrl, textContent) {
  if (!genAI) throw new Error("Chưa cấu hình GEMINI_API_KEY.");

  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const imagePart = await urlToGenerativePart(imageUrl);

  const prompt = `
Analyze the attached FBM shipping label image and the message text.
Extract the following information:
1. tracking: The outbound tracking number from the shipping label. (UPS, FedEx, USPS). Remove spaces/dashes.
2. asin: The ASIN specified in the message text (usually starts with 'B0'). Look closely at the message text.
3. qty: The quantity shipped (SL gửi) mentioned in the message text. Default to 1 if not specified.
4. sku: The SKU if mentioned, otherwise leave empty.
5. note: Any notes from the message text.

Message text: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_or_NOT_FOUND",
  "asin": "extracted_asin_or_NOT_FOUND",
  "qty": number,
  "sku": "extracted_sku_or_empty",
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;

  console.log("🤖 Đang gửi ảnh và text cho Gemini AI phân tích FBM...");
  const result = await model.generateContent([prompt, imagePart]);
  const responseText = result.response.text().trim();
  console.log(`🤖 Gemini FBM phản hồi:\n${responseText}`);
  
  let cleanJson = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
  return JSON.parse(cleanJson);
}

// 3. Hàm xử lý ảnh nhãn FBA bằng Gemini
async function extractFbaInfoWithGemini(imageUrl, textContent) {
  if (!genAI) throw new Error("Chưa cấu hình GEMINI_API_KEY.");

  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const imagePart = await urlToGenerativePart(imageUrl);

  const prompt = `
Analyze the attached FBA shipment label image and the message text.
IMPORTANT CONTEXT: Each box in this shipment contains IDENTICAL items (same ASINs, same quantities per box).
Extract the following information:
1. tracking: The FBA Shipment ID (starts with 'FBA' followed by alphanumeric, e.g. FBA15XXXXXX) or carrier tracking number.
2. boxes: The TOTAL number of boxes/thùng in the entire shipment. Look for phrases like "5 thùng", "5 boxes", "x5". Default to 1.
3. weight: The total weight from the message text (e.g. "45 lbs", "20 kg").
4. items: A list of ASINs and their quantities PER BOX (not total). Each box is identical.
   Example: if message says "5 thùng, mỗi thùng: B00NE23MT2: 10, B00NE23MT3: 5" then items = [{asin: B00NE23MT2, qtyPerBox: 10}, {asin: B00NE23MT3, qtyPerBox: 5}]
   If quantities are given as totals (not per box), still extract as-is in qtyPerBox and note it.
5. note: Any additional notes.

Message text: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_or_NOT_FOUND",
  "boxes": number,
  "weight": "extracted_weight_or_empty",
  "items": [
    { "asin": "ASIN", "sku": "extracted_sku_or_empty", "qtyPerBox": number }
  ],
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;

  console.log("🤖 Đang gửi ảnh và text cho Gemini AI phân tích FBA...");
  const result = await model.generateContent([prompt, imagePart]);
  const responseText = result.response.text().trim();
  console.log(`🤖 Gemini FBA phản hồi:\n${responseText}`);
  
  let cleanJson = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
  return JSON.parse(cleanJson);
}

// 3b. Hàm xử lý ảnh nhãn FBM Shipped bằng Gemini (Xác nhận gửi hàng)
async function extractFbmShippedInfoWithGemini(imageUrl, textContent) {
  if (!genAI) throw new Error("Chưa cấu hình GEMINI_API_KEY.");

  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const imagePart = await urlToGenerativePart(imageUrl);

  const prompt = `
Analyze the attached FBM shipping label image and the message text.
This is a shipped FBM order from the prep warehouse.
Extract:
1. tracking: The outbound carrier tracking number shown on the shipping label (e.g. USPS, UPS, FedEx, DHL tracking number). Remove any spaces or dashes.
2. note: Any additional notes or status from the text message.

Message text: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_or_NOT_FOUND",
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;

  console.log("🤖 Đang gửi ảnh và text cho Gemini AI phân tích FBM Shipped...");
  const result = await model.generateContent([prompt, imagePart]);
  const responseText = result.response.text().trim();
  console.log(`🤖 Gemini FBM Shipped phản hồi:\n${responseText}`);
  
  let cleanJson = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
  return JSON.parse(cleanJson);
}

// 3c. Hàm xử lý ảnh mua hàng RA (Texas) bằng Gemini
async function extractRaInfoWithGemini(imageUrls, textContent, authorName) {
  if (!genAI) throw new Error("Chưa cấu hình GEMINI_API_KEY.");

  // Đọc danh sách inventory từ db.json để gửi kèm cho Gemini khớp sản phẩm
  let inventoryContext = "";
  try {
    const dbPath = path.join(__dirname, 'db.json');
    if (fs.existsSync(dbPath)) {
      const dbData = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      const list = dbData.asinList || [];
      inventoryContext = list.map(item => `- ASIN: \`${item.asin}\` | Description: "${item.description}" | SKU: \`${item.sku}\``).join('\n');
    }
  } catch (err) {
    console.error("⚠️ Lỗi đọc inventory list từ db.json:", err);
  }

  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  const imageParts = await Promise.all(imageUrls.map(url => urlToGenerativePart(url)));

  const prompt = `
Analyze the attached images (which may include a retail store receipt, a product packaging, or a barcode) and the Discord chat message text.
Extract the following Retail Arbitrage (RA) purchase details:
1. date: The purchase date (format: DD/MM/YYYY) found on the receipt or message. If not found, use today's date or leave empty.
2. buyer: The person who bought the items. If mentioned in the message (e.g., "Sơn mua", "Hùng mua"), use that. Otherwise, default to "${authorName}".
3. store: The store name (e.g., TARGET, WALMART, Costco, Kroger, H-E-B, etc.). Look at the top of the receipt or in the message text.
4. storeAddress: The address, branch name, or city of the store if visible on the receipt (e.g., "North Dallas", "Coit Rd").
5. asin: Look at the product in the images or receipt items. Match it to ONE of the products in the "INVENTORY PRODUCTS FOR MATCHING" list below. If you find a match based on brand, packaging, name, or description, extract its ASIN. If no match is found, check if an ASIN (10-character alphanumeric starting with B0...) is written in the message or receipt. If still not found, leave empty.
6. productId: The UPC or barcode number (usually a 12-digit number like 8931234567 or similar barcode value) from the product image or receipt line item.
7. pack: Pack specification if mentioned (e.g., "Pack 6", "Pack 12", "hộp 6").
8. qtyNeeded: The target/needed quantity if mentioned in the message (e.g., "cần 50", "plan 100"). Default to 0.
9. qtyBought: The quantity actually bought. Look for the quantity next to the item on the receipt or mentioned in the message (e.g., "mua 30", "bought 30", "lấy 30"). If not specified in text, look at the quantity on the receipt for the matched product. Default to 1.
10. costUnit: The unit price ($) of the item. Look for the price on the receipt or mentioned in the message (e.g., "$12.50", "giá 10$").
11. note: Any other notes or comments from the message text.

INVENTORY PRODUCTS FOR MATCHING:
${inventoryContext}

Message text: "${textContent}"

Return the output strictly in the following JSON format:
{
  "date": "DD/MM/YYYY or empty",
  "buyer": "buyer_name",
  "store": "STORE_NAME",
  "storeAddress": "store_location_or_empty",
  "asin": "extracted_asin_or_empty",
  "productId": "barcode_or_upc_or_empty",
  "pack": "pack_spec_or_empty",
  "qtyNeeded": number,
  "qtyBought": number,
  "costUnit": number,
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;

  console.log("🤖 Đang gửi ảnh và đối chiếu danh mục kho bằng Gemini AI...");
  const result = await model.generateContent([prompt, ...imageParts]);
  const responseText = result.response.text().trim();
  console.log(`🤖 Gemini RA phản hồi:\n${responseText}`);
  
  let cleanJson = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
  return JSON.parse(cleanJson);
}

// 4. Hàm phân tích tin nhắn dạng text-only bằng Gemini
async function parseTextOnlyWithGemini(textContent, mode, authorName) {
  if (!genAI) throw new Error("Chưa cấu hình GEMINI_API_KEY.");

  const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  let prompt = "";
  
  if (mode === "fbm") {
    prompt = `
Analyze the text content for an FBM outbound order:
Extract:
1. tracking: Outbound tracking number if mentioned.
2. asin: ASIN (e.g., B00NE23MT2).
3. qty: Shipped quantity. Default to 1.
4. sku: SKU if mentioned.
5. note: Notes.

Message: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_or_empty",
  "asin": "extracted_asin_or_NOT_FOUND",
  "qty": number,
  "sku": "extracted_sku_or_empty",
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;
  } else if (mode === "fba") {
    prompt = `
Analyze the text content for an FBA shipment:
IMPORTANT CONTEXT: Each box in the shipment contains IDENTICAL items (same ASINs, same quantities).
Extract:
1. tracking: Shipment ID or tracking number.
2. boxes: Total number of boxes/thùng (e.g. "5 thùng", "x5 boxes"). Default to 1.
3. weight: Weight (e.g. "45 lbs").
4. items: List of ASINs and their quantity PER BOX (mỗi thùng). All boxes are identical.
   Example input: "5 thùng, mỗi thùng: B00X: 10, B00Y: 5" → items = [{asin: B00X, qtyPerBox: 10}, {asin: B00Y, qtyPerBox: 5}]
5. note: Notes.

Message: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_or_empty",
  "boxes": number,
  "weight": "extracted_weight_or_empty",
  "items": [
    { "asin": "ASIN", "sku": "extracted_sku_or_empty", "qtyPerBox": number }
  ],
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;
  } else if (mode === "fbm_shipped") {
    prompt = `
Analyze the text content for a shipped FBM order:
Extract:
1. tracking: Outbound carrier tracking number if mentioned.
2. note: Notes.

Message: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_or_empty",
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;
  } else if (mode === "ra") {
    // Đọc danh sách inventory từ db.json để gửi kèm cho Gemini khớp sản phẩm
    let inventoryContext = "";
    try {
      const dbPath = path.join(__dirname, 'db.json');
      if (fs.existsSync(dbPath)) {
        const dbData = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
        const list = dbData.asinList || [];
        inventoryContext = list.map(item => `- ASIN: \`${item.asin}\` | Description: "${item.description}" | SKU: \`${item.sku}\``).join('\n');
      }
    } catch (err) {
      console.error("⚠️ Lỗi đọc inventory list từ db.json:", err);
    }

    prompt = `
Analyze the text content for a Retail Arbitrage (RA) purchase:
Extract:
1. date: Date (DD/MM/YYYY) if mentioned.
2. buyer: Buyer name (default to "${authorName}").
3. store: Store name (e.g., TARGET, WALMART).
4. storeAddress: Store address/location if mentioned.
5. asin: Match the product name, keywords, or description mentioned in the message text to ONE of the products in the "INVENTORY PRODUCTS FOR MATCHING" list below and use its ASIN. If no match is found, check if an ASIN (10-character alphanumeric starting with B0...) is directly written. If still not found, leave empty.
6. productId: Barcode/UPC number.
7. pack: Pack spec.
8. qtyNeeded: Quantity needed. Default to 0.
9. qtyBought: Quantity bought. Default to 1.
10. costUnit: Unit price ($).
11. note: Note.

INVENTORY PRODUCTS FOR MATCHING:
${inventoryContext}

Message: "${textContent}"

Return the output strictly in the following JSON format:
{
  "date": "DD/MM/YYYY or empty",
  "buyer": "buyer_name",
  "store": "STORE_NAME",
  "storeAddress": "store_location_or_empty",
  "asin": "extracted_asin_or_empty",
  "productId": "barcode_or_upc_or_empty",
  "pack": "pack_spec_or_empty",
  "qtyNeeded": number,
  "qtyBought": number,
  "costUnit": number,
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;
  } else {
    // Inbound
    prompt = `
Analyze the text content for an Inbound shipment:
Extract:
1. tracking: Tracking number.
2. qtyReceived: Received quantity.
3. note: Notes.

Message: "${textContent}"

Return the output strictly in the following JSON format:
{
  "tracking": "extracted_tracking_or_NOT_FOUND",
  "qtyReceived": number,
  "note": "extracted_note_or_empty"
}
Do not include any markdown formatting or extra text. Return only the raw JSON.
`;
  }

  console.log(`🤖 Đang dùng Gemini để phân tích tin nhắn dạng text (chế độ: ${mode})...`);
  const result = await model.generateContent(prompt);
  const responseText = result.response.text().trim();
  console.log(`🤖 Gemini Text Parser phản hồi:\n${responseText}`);
  
  let cleanJson = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
  return JSON.parse(cleanJson);
}

client.once('ready', () => {
  console.log(`🤖 Bot Discord đã sẵn sàng hoạt động với tên: ${client.user.tag}`);
  console.log('--- DANH SÁCH SERVER BOT ĐANG THAM GIA ---');
  client.guilds.cache.forEach(guild => {
    console.log(`Server: ${guild.name} (ID: ${guild.id})`);
    guild.channels.cache.forEach(channel => {
      if (channel.isTextBased()) {
        console.log(`  - Kênh: #${channel.name} (ID: ${channel.id})`);
      }
    });
  });
  console.log('------------------------------------------');
});

client.on('messageCreate', async (message) => {
  // Bỏ qua tin nhắn từ chính bot
  if (message.author.bot) return;

  const isMainChannel = message.channel.id === config.CHANNEL_ID;
  const isFbmShippedChannel = message.channel.id === config.FBM_SHIPPED_CHANNEL_ID;
  const isFbaChannel = message.channel.id === config.FBA_CHANNEL_ID;
  const isRaChannel = Array.isArray(config.RA_CHANNEL_IDS)
    ? config.RA_CHANNEL_IDS.includes(message.channel.id)
    : message.channel.id === config.RA_CHANNEL_ID;

  // Chỉ đọc tin nhắn từ các kênh đã cấu hình
  if (!isMainChannel && !isFbmShippedChannel && !isFbaChannel && !isRaChannel) return;

  console.log(`💬 Nhận tin nhắn từ kênh [${message.channel.name || 'Không rõ'}] bởi [${message.author.tag}]: "${message.content}"`);

  // Kiểm tra xem tin nhắn có chứa ảnh đính kèm không
  const imageAttachment = message.attachments.find(att => {
    const isImage = att.contentType && att.contentType.startsWith('image/');
    const hasImgExt = /\.(jpg|jpeg|png|webp|gif)$/i.test(att.name || '');
    return isImage || hasImgExt;
  });

  if (!genAI) {
    message.reply("⚠️ Lỗi: Chưa cấu hình GEMINI_API_KEY trong file `config.js`!");
    return;
  }

  message.channel.sendTyping();

  try {
    let data = null;
    let mode = "";
    const authorName = message.member ? message.member.displayName : message.author.username;

    if (isRaChannel) {
      mode = "ra";
      // Thu thập tất cả ảnh đính kèm (hỗ trợ nhiều ảnh: sản phẩm + hóa đơn)
      const imageAttachments = message.attachments.filter(att => {
        const isImage = att.contentType && att.contentType.startsWith('image/');
        const hasImgExt = /\.(jpg|jpeg|png|webp|gif)$/i.test(att.name || '');
        return isImage || hasImgExt;
      });

      if (imageAttachments.size > 0) {
        console.log(`📸 Kênh RA - Phát hiện ${imageAttachments.size} ảnh đính kèm`);
        const imageUrls = imageAttachments.map(att => att.url);
        data = await extractRaInfoWithGemini(imageUrls, message.content || "", authorName);

        // Download ảnh đầu tiên về làm receipt cục bộ trên server
        const firstAttachment = imageAttachments.first();
        const ext = path.extname(firstAttachment.name || '').toLowerCase() || '.jpg';
        const fileName = `ra-receipt-${Date.now()}${ext}`;
        const localReceiptUrl = await downloadFile(firstAttachment.url, fileName);
        if (localReceiptUrl) {
          data.receiptUrl = localReceiptUrl;
        }
      } else {
        console.log(`💬 Kênh RA - Xử lý tin nhắn dạng text`);
        data = await parseTextOnlyWithGemini(message.content || "", "ra", authorName);
      }
    } else if (isFbmShippedChannel) {
      mode = "fbm_shipped";
      if (imageAttachment) {
        console.log(`📸 Kênh FBM Shipped - Phát hiện ảnh đính kèm: ${imageAttachment.url}`);
        data = await extractFbmShippedInfoWithGemini(imageAttachment.url, message.content || "");
      } else {
        console.log(`💬 Kênh FBM Shipped - Xử lý tin nhắn dạng text`);
        data = await parseTextOnlyWithGemini(message.content || "", "fbm_shipped", authorName);
      }
    } else if (isFbaChannel) {
      // Kênh FBA chuyên dụng - luôn dùng mode FBA
      mode = "fba";
      if (imageAttachment) {
        console.log(`📸 Kênh FBA - Phát hiện ảnh đính kèm: ${imageAttachment.url}`);
        data = await extractFbaInfoWithGemini(imageAttachment.url, message.content || "");
      } else {
        console.log(`💬 Kênh FBA - Xử lý tin nhắn dạng text`);
        data = await parseTextOnlyWithGemini(message.content || "", "fba", authorName);
      }
    } else {
      // Phân loại chế độ từ Kênh Chính (Inbound, FBM, FBA)
      const content = message.content || "";
      const isFbm = /\b(FBM|BM)\b/i.test(content);
      const isFba = /\bFBA\b/i.test(content);
      const isInbound = /nhận|inbound|nhập|receipt/i.test(content);

      // Nếu không có ảnh và cũng không khớp từ khóa nghiệp vụ nào thì bỏ qua
      if (!imageAttachment && !isFbm && !isFba && !isInbound) {
        console.log(`   👉 Bỏ qua vì không chứa ảnh và không có từ khóa nghiệp vụ.`);
        return;
      }

      mode = "inbound";
      if (isFbm) mode = "fbm";
      else if (isFba) mode = "fba";

      if (imageAttachment) {
        console.log(`📸 Kênh Chính - Phát hiện ảnh đính kèm: ${imageAttachment.url} (Mode: ${mode})`);
        if (mode === "fbm") {
          data = await extractFbmInfoWithGemini(imageAttachment.url, content);
        } else if (mode === "fba") {
          data = await extractFbaInfoWithGemini(imageAttachment.url, content);
        } else {
          data = await extractInboundInfoWithGemini(imageAttachment.url, content);
        }
      } else {
        console.log(`💬 Kênh Chính - Xử lý tin nhắn dạng text (Mode: ${mode})`);
        data = await parseTextOnlyWithGemini(content, mode, authorName);
      }
    }

    if (mode === 'ra') {
      if (!data || !data.store || !data.qtyBought) {
        message.reply(`❌ Không thể tìm thấy thông tin Cửa hàng hoặc Số lượng mua từ tin nhắn/ảnh chụp này. Boss vui lòng ghi rõ Cửa hàng (Target, Walmart...) và Số lượng nhé!`);
        return;
      }
      if (!data.buyer) data.buyer = authorName;
    } else {
      if (!data || !data.tracking || data.tracking === 'NOT_FOUND' || data.tracking === '') {
        message.reply(`❌ Không thể tìm thấy mã Tracking/Vận đơn hợp lệ từ tin nhắn/ảnh chụp này. Boss vui lòng kiểm tra lại nhé!`);
        return;
      }
    }

    // Đính kèm hành động
    data.action = mode;
    console.log(`🔍 Đang gửi dữ liệu sang Local Server. Payload: ${JSON.stringify(data)}`);

    const response = await fetch(config.GOOGLE_WEBAPP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

    const result = await response.json();
    const verText = result.version ? `\n*(Script Version: ${result.version})*` : '\n*(Script Version: v5-local-db)*';

    if (result.status === 'success') {
      if (mode === 'inbound') {
        if (result.isMismatch) {
          message.reply(`⚠️ **CẢNH BÁO: LỆCH SỐ LƯỢNG MUA VÀ THỰC NHẬN!** ⚠️\n- **Tracking**: \`${data.tracking}\`\n- **Số lượng đặt (Qty Ordered)**: **${result.qtyOrdered}**\n- **Số lượng thực nhận (Qty Received)**: **${result.qtyReceived}**\n- **Chênh lệch**: **${result.qtyReceived - result.qtyOrdered}**\n- **Ghi chú**: *${data.note || 'Không có'}*\n👉 Dòng **${result.row}** trên Google Sheet đã được tự động bôi đỏ để cảnh báo!${verText}`);
        } else {
          message.reply(`✅ **[Inbound] Tự động cập nhật thành công (Khớp số lượng!)**\n- **Tracking**: \`${data.tracking}\`\n- **Số lượng**: **${data.qtyReceived}**\n- **Ghi chú**: *${data.note || 'Không có'}*\n(Đã cập nhật vào Google Sheet và cộng dồn kho Stock)${verText}`);
        }
      } else if (mode === 'fbm') {
        message.reply(`✅ **[FBM] Ghi nhận xuất kho FBM thành công!**\n- **ASIN**: \`${data.asin}\`\n- **Số lượng**: **${data.qty}**\n- **Tracking**: \`${data.tracking || 'Không có'}\`\n- **Ghi chú**: *${data.note || 'Không có'}*\n(Đã ghi vào sheet FBM Tracking và trừ tồn kho Stock)${verText}`);
      } else if (mode === 'fba') {
        const itemDetails = (data.items || []).map(item => {
          const skuText = item.sku ? ` (SKU: \`${item.sku}\`)` : '';
          return `  + \`${item.asin}\`${skuText}: **${item.qtyPerBox}** pcs/thùng × **${data.boxes}** thùng = **${item.totalQty || item.qtyPerBox * data.boxes}** pcs tổng`;
        }).join('\n');
        message.reply(`✅ **[FBA] Ghi nhận lô hàng FBA thành công!**\n- **Shipment ID/Tracking**: \`${data.tracking || 'Không có'}\`\n- **Số thùng**: **${data.boxes || 1}**\n- **Cân nặng**: **${data.weight || 'Không có'}**\n- **Danh sách sản phẩm (mỗi thùng × tổng thùng)**:\n${itemDetails}\n- **Ghi chú**: *${data.note || 'Không có'}*\n(Đã trừ tồn kho theo tổng số lượng thực xuất)${verText}`);
      } else if (mode === 'fbm_shipped') {
        message.reply(`✅ **[FBM] Xác nhận đã gửi hàng thành công!**\n- **Mã vận đơn (Tracking)**: \`${data.tracking}\`\n- **Chi tiết**: ${result.message}${verText}`);
      } else if (mode === 'ra') {
        const itemDetail = data.asin ? `\n- **ASIN**: \`${data.asin}\`` : '';
        const prodIdDetail = data.productId ? `\n- **Mã sản phẩm (UPC)**: \`${data.productId}\`` : '';
        const packDetail = data.pack ? `\n- **Quy cách**: **${data.pack}**` : '';
        const qtyNeedDetail = data.qtyNeeded ? `\n- **Số lượng cần (Target)**: **${data.qtyNeeded}**` : '';
        const priceDetail = data.costUnit ? `\n- **Đơn giá**: **$${data.costUnit.toFixed(2)}**` : '';
        const totalDetail = data.costUnit && data.qtyBought ? `\n- **Tổng tiền**: **$${(data.costUnit * data.qtyBought).toFixed(2)}**` : '';
        const receiptDetail = data.receiptUrl ? `\n- **Hóa đơn**: [Xem hóa đơn](http://localhost:3000${data.receiptUrl})` : '';
        
        message.reply(`✅ **[Retail Arbitrage] Tự động ghi nhận đơn mua RA thành công!**
- **Ngày mua**: **${result.ra.date || data.date}**
- **Người mua**: **${result.ra.buyer || data.buyer}**
- **Cửa hàng**: **${result.ra.store || data.store}** (Chi nhánh: *${result.ra.storeAddress || data.storeAddress || 'Không có'}*)${itemDetail}${prodIdDetail}${packDetail}${qtyNeedDetail}
- **Số lượng mua**: **${result.ra.qtyBought || data.qtyBought}** pcs${priceDetail}${totalDetail}${receiptDetail}
- **Trạng thái kho**: **${result.ra.status}**
- **Ghi chú**: *${result.ra.note || 'Không có'}*${verText}`);
      }
    } else {
      message.reply(`❌ Lỗi cập nhật: ${result.message}${verText}`);
    }

  } catch (error) {
    message.reply(`❌ Đã xảy ra lỗi hệ thống: ${error.message}`);
    console.error('Chi tiết lỗi:', error);
  }
});

// Đăng nhập bot
client.login(config.DISCORD_TOKEN);
