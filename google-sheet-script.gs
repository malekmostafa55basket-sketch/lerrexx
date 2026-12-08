// Paste this whole file into Google Apps Script (Extensions > Apps Script) in your sheet.
// Change the secret below to any long random text, and use the SAME text as "sheetsSecret" in config.json.
const SECRET = 'CHANGE-ME-to-a-long-random-text';

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return ContentService.createTextOutput('bad request'); }
  if (d.secret !== SECRET) return ContentService.createTextOutput('forbidden');

  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  if (sh.getLastRow() === 0) {
    sh.appendRow(['Order #', 'Date (UTC)', 'Name', 'Phone', 'Email', 'Address', 'Items', 'Total (LE)']);
    sh.getRange('B:G').setNumberFormat('@'); // plain text: keeps 0 at the start of phones, blocks formulas
    sh.setFrozenRows(1);
  }
  // do not add the same order twice
  const last = sh.getLastRow();
  const ids = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().flat() : [];
  if (ids.indexOf(d.id) === -1) {
    sh.appendRow([d.id, d.created_at, d.name, d.phone, d.email, d.address, d.items, d.total]);
  }
  return ContentService.createTextOutput('ok');
}
