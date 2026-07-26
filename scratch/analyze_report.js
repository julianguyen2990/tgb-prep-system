const fs = require('fs');
const path = require('path');

const filePath = 'D:\\AMZ VEEFOOD APP\\TGB\\All+Listings+Report_07-07-2026.txt';
const content = fs.readFileSync(filePath, 'utf-8');
const lines = content.split('\n');

const headers = lines[0].split('\t').map(h => h.trim());
console.log('Headers:', headers);

const asinIndex = headers.indexOf('asin1');
const skuIndex = headers.indexOf('seller-sku');
const nameIndex = headers.indexOf('item-name');
const statusIndex = headers.indexOf('status');

console.log(`Indices - ASIN: ${asinIndex}, SKU: ${skuIndex}, Name: ${nameIndex}, Status: ${statusIndex}`);

const asinToSkus = {};
const activeAsinToSkus = {};

for (let i = 1; i < lines.length; i++) {
  if (!lines[i].trim()) continue;
  const cols = lines[i].split('\t');
  const asin = cols[asinIndex] ? cols[asinIndex].trim() : '';
  const sku = cols[skuIndex] ? cols[skuIndex].trim() : '';
  const status = cols[statusIndex] ? cols[statusIndex].trim() : '';
  
  if (asin && sku) {
    if (!asinToSkus[asin]) asinToSkus[asin] = [];
    asinToSkus[asin].push(sku);
    
    if (status.toLowerCase() === 'active') {
      if (!activeAsinToSkus[asin]) activeAsinToSkus[asin] = [];
      activeAsinToSkus[asin].push(sku);
    }
  }
}

console.log('Total unique ASINs:', Object.keys(asinToSkus).length);
const multiSkus = Object.entries(asinToSkus).filter(([asin, skus]) => skus.length > 1);
console.log('ASINs with multiple SKUs (total):', multiSkus.length);
if (multiSkus.length > 0) {
  console.log('Examples of ASINs with multiple SKUs:', multiSkus.slice(0, 5));
}

const activeMultiSkus = Object.entries(activeAsinToSkus).filter(([asin, skus]) => skus.length > 1);
console.log('Active ASINs with multiple SKUs:', activeMultiSkus.length);
if (activeMultiSkus.length > 0) {
  console.log('Examples of Active ASINs with multiple SKUs:', activeMultiSkus.slice(0, 5));
}
