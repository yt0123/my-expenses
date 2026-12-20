// Loads every .gs file under src/ into one scope, the way Apps Script does, so the
// tests can call the parts that do not need Google services.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EXPORTED = [
  // Api.gs
  'apiClients_', 'handleApi_', 'apiEntry_', 'summarizeMonth_', 'monthTransactions_', 'isMonthKey_',
  // DataTabs.gs
  'CURRENCIES', 'TX', 'RC', 'RC_COLS', 'CATEGORY_LIST_COL', 'PLAN_SUMMARY_COL',
  'categoryTypeCheckFormula_', 'planSummaryFormulas_', 'subcategoryCheckFormula_',
  // Form.gs
  'FORM_ITEMS', 'categoryChoices_', 'entryFromForm_',
  // I18n.gs
  'MESSAGES', 'LANGUAGE_DEFAULTS', 'langOf_',
  // Import.gs
  'jsonForHtml_', 'parseCsv_', 'parseDate_', 'ymdKey_', 'normalizeText_', 'guessMapping_',
  'statementEntries_', 'matchExisting_',
  // Receipt.gs
  'receiptFromJson_', 'receiptEntries_',
  // Recurring.gs
  'isDue_', 'chargeDay_',
  // Sample.gs
  'SAMPLE', 'sampleRows_',
  // Summaries.gs
  'MONTHLY_COLS', 'DASHBOARD_KPIS', 'DASHBOARD_YEAR_KPIS', 'DASHBOARD_UP_IS_GOOD',
  'DASHBOARD_UP_IS_BAD', 'DASHBOARD_NOT_PREVIOUS', 'firstExpenseCategory_', 'signedFormat_',
  'monthSummaryRow_', 'categoryTree_',
  // Transactions.gs
  'transactionRow_', 'runsOf_',
  // Util.gs
  'codeOf_', 'addMonths_', 'monthKeyOf_', 'roundMoney_', 'colNumber_', 'colLetter_', 'parseAmount_',
  'headerWidth_',
  // adapters/Gemini.gs
  'geminiText_',
  // adapters/Line.gs
  'lineMemberFor_',
];

function loadGas() {
  const dir = path.join(__dirname, '..', 'src');
  // Subfolders too (e.g. adapters/): clasp pushes them as "adapters/Line" into the same scope.
  const source = fs.readdirSync(dir, { recursive: true })
    .filter((f) => f.endsWith('.gs'))
    .sort()
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');
  const context = vm.createContext({});
  vm.runInContext(`${source}\nthis.__gas = { ${EXPORTED.join(', ')} };`, context);
  return context.__gas;
}

const gas = loadGas();
module.exports = { gas, LANGS: Object.keys(gas.MESSAGES) };
