const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, '..', 'Tchrist X RA Team TX Prep.xlsx');

try {
  const workbook = xlsx.readFile(filePath);
  const sheet = workbook.Sheets['RA- In Store'];
  
  // Convert sheet to objects
  const data = xlsx.utils.sheet_to_json(sheet, { defval: '' });
  console.log(`Total rows parsed: ${data.length}`);
  
  // Filter for rows that have at least some meaningful fields (like BUYER, STORE, or ASIN)
  const nonEmpty = data.filter(row => {
    return row['BUYER'] || row['STORE'] || row['ASIN'] || row['PRODUCT NAME'] || row['QTY BOUGHT'];
  });
  
  console.log(`Non-empty rows: ${nonEmpty.length}`);
  console.log('Sample rows:');
  console.log(JSON.stringify(nonEmpty.slice(0, 10), null, 2));
} catch (error) {
  console.error('Error reading excel file:', error);
}
