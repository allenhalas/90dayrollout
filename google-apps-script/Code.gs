/**
 * 90-Day Rollout — CRM sheet receiver
 *
 * 1. Create a Google Sheet called "90-Day Rollout CRM".
 * 2. Extensions > Apps Script, paste this file, save.
 * 3. Project Settings > Script properties > add SECRET = (any long random string).
 *    Use the same value for GOOGLE_SHEET_SECRET in Netlify.
 * 4. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 * 5. Copy the web app URL into Netlify as GOOGLE_SHEET_WEBHOOK_URL.
 *
 * Rows are upserted by email, so status changes (paid, canceled, comped) update the same row.
 */
const HEADERS = ['Email', 'Username', 'Status', 'Plan', 'Source', 'Signed up', 'Last updated'];

function doPost(e) {
  const body = JSON.parse(e.postData.contents || '{}');
  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || body.secret !== secret) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'unauthorized' }));
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = getSheet_();
    const email = String(body.email || '').toLowerCase().trim();
    if (!email) throw new Error('missing email');
    const last = sheet.getLastRow();
    const emails = last > 1 ? sheet.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).toLowerCase()) : [];
    const idx = emails.indexOf(email);
    const now = new Date();
    if (idx === -1) {
      sheet.appendRow([email, body.username || '', body.status || 'none', body.plan || '', body.source || 'signup',
        body.signed_up ? new Date(body.signed_up) : now, now]);
    } else {
      const row = idx + 2;
      sheet.getRange(row, 2, 1, 4).setValues([[body.username || sheet.getRange(row, 2).getValue(), body.status || '', body.plan || '',
        sheet.getRange(row, 5).getValue() || body.source || '']]);
      sheet.getRange(row, 7).setValue(now);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true }));
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }));
  } finally {
    lock.releaseLock();
  }
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('Users');
  if (!sheet) {
    sheet = ss.insertSheet('Users');
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  return sheet;
}
