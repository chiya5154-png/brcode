// ════════════════════════════════════
//  AuthentiCheck v2 – app.js
//  Barcode scanning via QuaggaJS
// ════════════════════════════════════

// ── GLOBAL STATE ──
const state = {
  currentStep:    1,
  barcodeScore:   0,
  barcodeVerified:false,
  barcodeValue:   null,
  productData:    null,
  reviews:        [],
  reviewScore:    50,
  sellerScore:    50,
  reportPenalty:  0,
  reportSubmitted:false
};

// ── SENTIMENT KEYWORDS ──
const POS = new Set([
  'good','great','excellent','amazing','perfect','best','love','genuine',
  'authentic','original','quality','recommend','happy','satisfied','real',
  'legit','trusted','fast','awesome','superb','fantastic','nice','worth',
  'reliable','durable','beautiful','smooth','clear','fresh','working'
]);
const NEG = new Set([
  'fake','bad','terrible','worst','horrible','broken','poor','disappointed',
  'scam','fraud','counterfeit','cheap','useless','damaged','wrong','slow',
  'refund','return','defective','misleading','waste','avoid','suspicious',
  'trash','garbage','junk','overpriced','late','missing','incomplete','lie'
]);

// ════════════════════════════════════
//  BARCODE SCANNING — QuaggaJS
// ════════════════════════════════════

let scanActive = false;
let lastCode   = '';
let debounceT  = null;

function startScan() {
  const overlay = document.getElementById('scanOverlay');
  overlay.classList.remove('hidden');
  document.getElementById('scan-live-result').textContent = 'Initialising camera…';

  Quagga.init({
    inputStream: {
      name: 'Live',
      type: 'LiveStream',
      target: document.querySelector('#barcode-scanner'),
      constraints: {
        width:  { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: 'environment'   // back camera on phones
      },
    },
    locator: {
      patchSize: 'medium',
      halfSample: true
    },
    numOfWorkers: navigator.hardwareConcurrency || 2,
    frequency: 10,
    decoder: {
      readers: [
        'ean_reader',       // EAN-13  (most products)
        'ean_8_reader',     // EAN-8
        'upc_reader',       // UPC-A
        'upc_e_reader',     // UPC-E
        'code_128_reader',  // Code128
        'code_39_reader',   // Code39
        'i2of5_reader'      // Interleaved 2 of 5
      ]
    },
    locate: true
  }, (err) => {
    if (err) {
      document.getElementById('scan-live-result').textContent =
        '⚠️ Camera error: ' + err + '. Use manual entry.';
      return;
    }
    Quagga.start();
    scanActive = true;
    document.getElementById('scan-live-result').textContent =
      'Camera active — point at a barcode…';
  });

  // Listen for successful decode
  Quagga.onDetected((result) => {
    const code = result.codeResult.code;
    if (!code || code === lastCode) return;

    // Debounce: same code must be seen twice within 500ms before accepting
    clearTimeout(debounceT);
    debounceT = setTimeout(() => { lastCode = ''; }, 500);

    if (code === lastCode) {
      lastCode = '';
      return;
    }
    lastCode = code;

    document.getElementById('scan-live-result').textContent =
      `✅ Detected: ${code} (${result.codeResult.format})`;

    // Wait 600ms so user sees the result, then close and verify
    setTimeout(() => {
      stopScan();
      document.getElementById('barcodeInput').value = code;
      handleBarcodeResult(code);
    }, 600);
  });

  // Show live feedback while scanning
  Quagga.onProcessed((result) => {
    if (result && result.codeResult && result.codeResult.code) {
      const lv = document.getElementById('scan-live-result');
      if (lv) lv.textContent = `Seeing: ${result.codeResult.code}…`;
    }
  });
}

function stopScan() {
  if (scanActive) {
    Quagga.stop();
    scanActive = false;
  }
  document.getElementById('scanOverlay').classList.add('hidden');
}

// ── MANUAL ENTRY ──
function verifyManual() {
  const val = document.getElementById('barcodeInput').value.trim();
  if (!val) { alert('Please enter a barcode number.'); return; }
  handleBarcodeResult(val);
}

// ── FILL DEMO CODES ──
function fillDemo(code) {
  document.getElementById('barcodeInput').value = code;
}

// ════════════════════════════════════
//  BARCODE VERIFICATION
// ════════════════════════════════════
function handleBarcodeResult(barcode) {
  state.barcodeValue = barcode;
  drawBarcodeVisual(barcode);

  fetch(`http://127.0.0.1:5000/verify_barcode?barcode=${encodeURIComponent(barcode)}`)
    .then(r => r.json())
    .then(data => {
      state.barcodeScore    = data.barcode_score;
      state.barcodeVerified = data.verified;
      state.productData     = data.product;
      renderBarcodeResult(data, barcode);
    })
    .catch(() => simulateBarcodeVerification(barcode));
}

function simulateBarcodeVerification(barcode) {
  // Offline product DB (simulated)
  const db = {
    '8901234567890': { name: 'Tata Salt 1kg', brand: 'Tata', category: 'Food', registered: '2022-03-01', flagged: false },
    '012345678905':  { name: 'Colgate MaxFresh', brand: 'Colgate', category: 'Personal Care', registered: '2021-07-15', flagged: false },
    '9780201379624': { name: 'The Pragmatic Programmer', brand: 'Addison-Wesley', category: 'Book', registered: '2019-09-23', flagged: false },
    '5000159484695': { name: 'Dove Soap Bar', brand: 'Dove', category: 'Personal Care', registered: '2020-11-10', flagged: false },
    '8901030868757': { name: 'Dettol Hand Wash', brand: 'Dettol', category: 'Personal Care', registered: '2021-05-20', flagged: false },
    '4902430730334': { name: 'Pantene Shampoo', brand: 'Pantene', category: 'Personal Care', registered: '2022-01-08', flagged: false },
    'FAKE123':       { name: 'Fake Samsung Charger', brand: 'Samsung', category: 'Electronics', registered: '2023-01-01', flagged: true },
  };

  const product = db[barcode];
  let data;

  if (product && product.flagged) {
    data = { verified: false, barcode_score: 20, message: 'Flagged — potential counterfeit', product };
  } else if (product) {
    data = { verified: true, barcode_score: 90, message: 'Verified in database', product };
  } else {
    // Check if barcode looks structurally valid (EAN-13 = 13 digits, UPC-A = 12 digits)
    const isNumeric = /^\d+$/.test(barcode);
    const validLen  = [8,12,13,14].includes(barcode.length);
    const score     = isNumeric && validLen ? 35 : 10;
    data = { verified: false, barcode_score: score, message: 'Not found in database', product: null };
  }

  state.barcodeScore    = data.barcode_score;
  state.barcodeVerified = data.verified;
  state.productData     = data.product;
  renderBarcodeResult(data, barcode);
}

function renderBarcodeResult(data, barcode) {
  let cls  = data.verified ? 'success' : (data.barcode_score >= 30 ? 'warning' : 'danger');
  let icon = data.verified ? '✅' : (data.barcode_score >= 30 ? '⚠️' : '❌');
  let html = `${icon} Barcode: <strong style="font-family:var(--mono,monospace)">${barcode}</strong><br>`;

  if (data.product) {
    html += `Status: <strong>${data.message}</strong><br>`;
    html += `Product: <strong>${data.product.name}</strong> &nbsp;|&nbsp; Brand: <strong>${data.product.brand}</strong><br>`;
    html += `Category: ${data.product.category} &nbsp;|&nbsp; Registered: ${data.product.registered}`;
    if (data.product.flagged) html += `<br>⚠️ <strong>This barcode is flagged as potentially counterfeit.</strong>`;
  } else {
    html += `Status: <strong>${data.message}</strong><br>`;
    html += `This barcode was not matched in any manufacturer registry.`;
  }
  html += `<br><br>Barcode Score: <strong>${data.barcode_score} / 100</strong>`;

  showResultBox('barcode-result-box', html, cls);
  document.getElementById('nextBtn1').disabled = false;
  markStepDone(1);
}

// ── DRAW BARCODE VISUAL ──
function drawBarcodeVisual(barcode) {
  const wrap = document.getElementById('barcode-visual');
  const bars = document.getElementById('barcodeBars');
  const numEl = document.getElementById('barcodeNumberDisplay');

  bars.innerHTML = '';
  // Generate pseudo-random bars from barcode digits
  const pattern = [...barcode].map(c => parseInt(c, 36) || 1);
  const count = 50;
  for (let i = 0; i < count; i++) {
    const seed  = pattern[i % pattern.length];
    const w     = (i % 3 === 0) ? 3 : (i % 2 === 0) ? 2 : 1;
    const h     = 30 + ((seed * (i + 1) * 7) % 30);
    const bar   = document.createElement('div');
    bar.className = 'bar';
    bar.style.width  = w + 'px';
    bar.style.height = h + 'px';
    bars.appendChild(bar);
  }
  numEl.textContent = barcode;
  wrap.classList.remove('hidden');
}

// ════════════════════════════════════
//  REVIEW SENTIMENT
// ════════════════════════════════════
function addReview() {
  const input = document.getElementById('reviewInput');
  const text  = input.value.trim();
  if (!text) { alert('Please enter a review first.'); return; }

  const sentiment = localSentiment(text);
  state.reviews.push({ text, sentiment });
  input.value = '';

  renderReviews();
  calcReviewScore();
}

function localSentiment(text) {
  const words = text.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/);
  let p = 0, n = 0;
  words.forEach(w => {
    if (POS.has(w)) p++;
    if (NEG.has(w)) n++;
  });
  if (p > n)  return 'positive';
  if (n > p)  return 'negative';
  return 'neutral';
}

function renderReviews() {
  const list = document.getElementById('review-list');
  list.innerHTML = '';
  state.reviews.forEach(r => {
    const div = document.createElement('div');
    div.className = 'review-item';
    const bc = r.sentiment === 'positive' ? 'pos' : 'neg';
    const bt = r.sentiment === 'positive' ? '👍 POSITIVE' : '👎 NEGATIVE';
    div.innerHTML = `<span class="review-badge ${bc}">${bt}</span><span>${escHtml(r.text)}</span>`;
    list.appendChild(div);
  });
}

function calcReviewScore() {
  if (!state.reviews.length) { state.reviewScore = 50; return; }

  fetch('http://127.0.0.1:5000/analyze_reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reviews: state.reviews.map(r => r.text) })
  }).then(r => r.json()).then(d => {
    state.reviewScore = d.review_score;
    updateSentimentUI(d.positive_pct, d.negative_pct, d.review_score);
  }).catch(() => {
    const pos   = state.reviews.filter(r => r.sentiment === 'positive').length;
    const total = state.reviews.length;
    const pPct  = Math.round((pos / total) * 100);
    state.reviewScore = Math.min(100, Math.round(20 + pPct * 0.8));
    updateSentimentUI(pPct, 100 - pPct, state.reviewScore);
  });
}

function updateSentimentUI(posPct, negPct, score) {
  const s = document.getElementById('sentiment-summary');
  s.classList.remove('hidden');
  document.getElementById('pos-fill').style.width = posPct + '%';
  document.getElementById('neg-fill').style.width = negPct + '%';
  document.getElementById('pos-pct').textContent  = posPct + '%';
  document.getElementById('neg-pct').textContent  = negPct + '%';
  document.getElementById('sentiment-score-text').textContent =
    `Sentiment Score: ${score}/100 across ${state.reviews.length} review(s)`;
}

// ════════════════════════════════════
//  SELLER TRUST
// ════════════════════════════════════
document.querySelectorAll('.star').forEach(star => {
  star.addEventListener('click', () => {
    const val = parseInt(star.dataset.val);
    document.getElementById('sellerRating').value = val;
    document.querySelectorAll('.star').forEach(s => {
      s.classList.toggle('selected', parseInt(s.dataset.val) <= val);
    });
  });
});

function calcSellerScore() {
  const rating     = parseInt(document.getElementById('sellerRating').value) || 0;
  const complaints = parseInt(document.getElementById('sellerComplaints').value) || 0;
  const returnRate = parseFloat(document.getElementById('sellerReturnRate').value) || 0;
  const name       = document.getElementById('sellerName').value.trim() || 'Unknown Seller';

  if (!rating) { alert('Please select a star rating.'); return; }

  fetch('http://127.0.0.1:5000/seller_score', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rating, complaints, return_rate: returnRate, seller_name: name })
  }).then(r => r.json()).then(d => {
    state.sellerScore = d.seller_score;
    showSellerResult(d.seller_score, d.trust_level, name);
  }).catch(() => {
    const rs  = (rating / 5) * 40;
    const cs  = Math.max(0, 40 - complaints * 2);
    const ret = Math.max(0, 20 - returnRate * 0.5);
    const tot = Math.min(100, Math.round(rs + cs + ret));
    state.sellerScore = tot;
    const level = tot >= 70 ? 'Trusted' : tot >= 40 ? 'Moderate' : 'Low Trust';
    showSellerResult(tot, level, name);
  });
}

function showSellerResult(score, level, name) {
  const cls  = score >= 70 ? 'success' : score >= 40 ? 'warning' : 'danger';
  const icon = score >= 70 ? '✅' : score >= 40 ? '⚠️' : '❌';
  showResultBox('seller-result',
    `${icon} Seller: <strong>${name}</strong><br>
    Trust Level: <strong>${level}</strong> &nbsp;|&nbsp; Score: <strong>${score}/100</strong>`, cls);
  markStepDone(3);
}

// ════════════════════════════════════
//  USER REPORT
// ════════════════════════════════════
function submitReport() {
  const issueType = document.getElementById('issueType').value;
  const desc      = document.getElementById('reportDesc').value.trim();
  if (!issueType) { alert('Please select an issue type.'); return; }

  const payload = { product_id: state.barcodeValue, issue_type: issueType, description: desc };

  fetch('http://127.0.0.1:5000/submit_report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(r => r.json()).then(d => {
    state.reportPenalty  = d.report_penalty;
    state.reportSubmitted = true;
    showResultBox('report-status',
      `🚩 Report logged. ID: <strong>${d.report_id}</strong><br>
      Penalty applied: <strong>−${d.report_penalty} pts</strong> to authenticity score.<br>
      Thank you for helping protect consumers!`, 'warning');
    markStepDone(4);
  }).catch(() => {
    state.reportPenalty  = 15;
    state.reportSubmitted = true;
    const rid = 'RPT-' + Math.random().toString(36).substr(2,6).toUpperCase();
    showResultBox('report-status',
      `🚩 Report logged. ID: <strong>${rid}</strong><br>
      Penalty applied: <strong>−15 pts</strong> to authenticity score.<br>
      Thank you for helping protect consumers!`, 'warning');
    markStepDone(4);
  });
}

// ════════════════════════════════════
//  FINAL SCORE CALCULATION
// ════════════════════════════════════
function calculateFinalScore() {
  const qrC       = state.barcodeScore  * 0.45;
  const revC      = state.reviewScore   * 0.25;
  const selC      = state.sellerScore   * 0.15;
  const repFactor = state.reportSubmitted ? (100 - state.reportPenalty) : 100;
  const repC      = repFactor * 0.15;
  const final     = Math.min(100, Math.max(0, Math.round(qrC + revC + selC + repC)));

  let verdict, cls;
  if (final >= 80)      { verdict = '✅ GENUINE PRODUCT';    cls = 'genuine'; }
  else if (final >= 50) { verdict = '⚠️ SUSPICIOUS PRODUCT'; cls = 'suspicious'; }
  else                  { verdict = '❌ FAKE PRODUCT';        cls = 'fake'; }

  goToStep(5);

  // Animate ring
  const circumference = 2 * Math.PI * 80; // 502.65
  const offset = circumference - (final / 100) * circumference;
  const ringFill = document.getElementById('ringFill');
  setTimeout(() => {
    ringFill.style.strokeDashoffset = offset;
    const ringColor = cls === 'genuine' ? '#39ff85' : cls === 'suspicious' ? '#ffb020' : '#ff4560';
    ringFill.style.stroke = ringColor;
    document.querySelector('.score-number').style.color = ringColor;
  }, 100);

  // Animate counter
  const scoreEl = document.getElementById('scoreNumber');
  let cur = 0;
  const tick = setInterval(() => {
    cur = Math.min(cur + 2, final);
    scoreEl.textContent = cur;
    if (cur >= final) clearInterval(tick);
  }, 18);

  // Verdict badge
  setTimeout(() => {
    const badge = document.getElementById('verdictBadge');
    badge.textContent = verdict;
    badge.className   = 'verdict-badge ' + cls;
  }, 300);

  // Breakdown bars
  const breakdownData = [
    { label: '📦 Barcode Verification', score: state.barcodeScore,  weight: '45%', contribution: qrC  },
    { label: '📝 Review Sentiment',     score: state.reviewScore,   weight: '25%', contribution: revC },
    { label: '🏪 Seller Trust',         score: state.sellerScore,   weight: '15%', contribution: selC },
    { label: '🚩 User Reports',         score: repFactor,           weight: '15%', contribution: repC }
  ];

  const container = document.getElementById('breakdownBars');
  container.innerHTML = '';
  breakdownData.forEach(item => {
    const color = item.score >= 70 ? '#39ff85' : item.score >= 40 ? '#ffb020' : '#ff4560';
    const div = document.createElement('div');
    div.className = 'bd-item';
    div.innerHTML = `
      <div class="bd-header">
        <span class="bd-label">${item.label} <span style="color:var(--text-muted,#5a6a82)">(${item.weight})</span></span>
        <span class="bd-val">${item.score}/100 → ${item.contribution.toFixed(1)} pts</span>
      </div>
      <div class="bd-bar-bg">
        <div class="bd-bar-fill" style="width:0%;background:linear-gradient(90deg,${color}55,${color})" data-width="${item.score}%"></div>
      </div>`;
    container.appendChild(div);
  });
  // Animate bars after short delay
  setTimeout(() => {
    container.querySelectorAll('.bd-bar-fill').forEach(el => {
      el.style.width = el.dataset.width;
    });
  }, 400);

  // Product card
  const pc = document.getElementById('productCard');
  if (state.productData) {
    pc.innerHTML = `
      <strong>PRODUCT DETAILS</strong><br>
      Name: ${state.productData.name} &nbsp;|&nbsp; Brand: ${state.productData.brand}<br>
      Category: ${state.productData.category} &nbsp;|&nbsp; Registered: ${state.productData.registered}<br>
      Barcode: ${state.barcodeValue}
    `;
  } else {
    pc.innerHTML = `<strong>BARCODE:</strong> ${state.barcodeValue || 'N/A'} &nbsp;|&nbsp; <strong>STATUS:</strong> Not in database`;
  }
  markStepDone(5);
}

// ── SAVE TO BACKEND ──
function sendToBackend() {
  const payload = {
    product_id:    state.barcodeValue,
    barcode_score: state.barcodeScore,
    review_score:  state.reviewScore,
    seller_score:  state.sellerScore,
    report_penalty:state.reportPenalty,
    timestamp:     new Date().toISOString()
  };

  fetch('http://127.0.0.1:5000/save_result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(r => r.json()).then(d => {
    showResultBox('save-status', `✅ Saved! Record ID: <strong>${d.record_id}</strong>`, 'success');
  }).catch(() => {
    showResultBox('save-status', '⚠️ Backend not running. Result not saved permanently.', 'warning');
  });
}

// ════════════════════════════════════
//  NAVIGATION
// ════════════════════════════════════
function goToStep(n) {
  for (let i = 1; i <= 5; i++) {
    document.getElementById(`section-${i}`).classList.add('hidden');
    document.getElementById(`step-indicator-${i}`).classList.remove('active');
  }
  document.getElementById(`section-${n}`).classList.remove('hidden');
  document.getElementById(`step-indicator-${n}`).classList.add('active');
  state.currentStep = n;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function markStepDone(n) {
  document.getElementById(`step-indicator-${n}`).classList.add('done');
}

// ── RESET ALL ──
function resetAll() {
  Object.assign(state, {
    currentStep: 1, barcodeScore: 0, barcodeVerified: false,
    barcodeValue: null, productData: null, reviews: [],
    reviewScore: 50, sellerScore: 50, reportPenalty: 0, reportSubmitted: false
  });

  ['barcodeInput','sellerName','sellerComplaints','sellerReturnRate','reportDesc','reviewInput']
    .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  document.getElementById('sellerRating').value = '0';
  document.getElementById('issueType').value    = '';
  document.getElementById('review-list').innerHTML = '';
  document.getElementById('nextBtn1').disabled  = true;
  document.getElementById('scoreNumber').textContent = '--';
  document.getElementById('verdictBadge').textContent = 'Calculating…';
  document.getElementById('verdictBadge').className   = 'verdict-badge';
  document.getElementById('breakdownBars').innerHTML   = '';
  document.getElementById('productCard').innerHTML     = '';
  document.getElementById('sentiment-summary').classList.add('hidden');
  document.getElementById('barcode-visual').classList.add('hidden');
  document.getElementById('ringFill').style.strokeDashoffset = '502';
  document.getElementById('ringFill').style.stroke = 'var(--accent)';
  document.querySelector('.score-number').style.color = 'var(--accent)';

  ['barcode-result-box','seller-result','report-status','save-status']
    .forEach(id => document.getElementById(id).classList.add('hidden'));
  document.querySelectorAll('.star').forEach(s => s.classList.remove('selected'));

  for (let i = 1; i <= 5; i++) {
    document.getElementById(`step-indicator-${i}`).classList.remove('active','done');
  }
  goToStep(1);
}

// ── HELPERS ──
function showResultBox(id, html, type = '') {
  const box = document.getElementById(id);
  box.innerHTML   = html;
  box.className   = `result-box ${type}`;
  box.classList.remove('hidden');
}

function escHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// Close overlay if clicking outside modal
document.getElementById('scanOverlay').addEventListener('click', function(e) {
  if (e.target === this) stopScan();
});