"""
AuthentiCheck v2 – Flask Backend
Barcode-based fake product detection
Run: python app.py
"""

from flask import Flask, request, jsonify
from flask_cors import CORS
import json, os, uuid
from datetime import datetime

app = Flask(__name__)
CORS(app)

BASE_DIR      = os.path.dirname(os.path.abspath(__file__))
PRODUCTS_FILE = os.path.join(BASE_DIR, "data", "products.json")
REPORTS_FILE  = os.path.join(BASE_DIR, "data", "reports.json")
RESULTS_FILE  = os.path.join(BASE_DIR, "data", "results.json")

# ─── HELPERS ───────────────────────────────────────
def load_json(path):
    if not os.path.exists(path):
        return {}
    with open(path) as f:
        return json.load(f)

def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, indent=2)

# ─── BARCODE CHECKSUM VALIDATION ───────────────────
def validate_ean13(barcode: str) -> bool:
    """Validate EAN-13 checksum."""
    if len(barcode) != 13 or not barcode.isdigit():
        return False
    odds  = sum(int(barcode[i]) for i in range(0, 12, 2))
    evens = sum(int(barcode[i]) for i in range(1, 12, 2))
    check = (10 - ((odds + evens * 3) % 10)) % 10
    return check == int(barcode[12])

def validate_upca(barcode: str) -> bool:
    """Validate UPC-A checksum."""
    if len(barcode) != 12 or not barcode.isdigit():
        return False
    odds  = sum(int(barcode[i]) for i in range(0, 11, 2))
    evens = sum(int(barcode[i]) for i in range(1, 11, 2))
    check = (10 - ((odds * 3 + evens) % 10)) % 10
    return check == int(barcode[11])

def validate_ean8(barcode: str) -> bool:
    """Validate EAN-8 checksum."""
    if len(barcode) != 8 or not barcode.isdigit():
        return False
    odds  = sum(int(barcode[i]) for i in range(0, 7, 2))
    evens = sum(int(barcode[i]) for i in range(1, 7, 2))
    check = (10 - ((odds * 3 + evens) % 10)) % 10
    return check == int(barcode[7])

def check_barcode_structure(barcode: str) -> dict:
    """Check format and checksum of barcode."""
    result = {"format": "Unknown", "checksum_valid": False, "structural_score": 0}
    if len(barcode) == 13 and barcode.isdigit():
        result["format"] = "EAN-13"
        result["checksum_valid"] = validate_ean13(barcode)
    elif len(barcode) == 12 and barcode.isdigit():
        result["format"] = "UPC-A"
        result["checksum_valid"] = validate_upca(barcode)
    elif len(barcode) == 8 and barcode.isdigit():
        result["format"] = "EAN-8"
        result["checksum_valid"] = validate_ean8(barcode)
    elif barcode.isalnum() and 6 <= len(barcode) <= 20:
        result["format"] = "Code128/Code39"
        result["checksum_valid"] = True     # these don't use simple checksums

    if result["checksum_valid"]:
        result["structural_score"] = 40
    elif barcode.isdigit() and len(barcode) in [8, 12, 13, 14]:
        result["structural_score"] = 20    # right length but wrong checksum
    elif barcode.isalnum():
        result["structural_score"] = 10
    else:
        result["structural_score"] = 0

    return result

# ─── SENTIMENT ─────────────────────────────────────
POSITIVE_WORDS = {
    "good","great","excellent","amazing","perfect","best","love","genuine",
    "authentic","original","quality","recommend","happy","satisfied","real",
    "legit","trusted","fast","works","awesome","superb","fantastic","nice",
    "worth","reliable","durable","beautiful","smooth","clear","fresh"
}
NEGATIVE_WORDS = {
    "fake","bad","terrible","worst","horrible","broken","poor","disappointed",
    "scam","fraud","counterfeit","cheap","useless","damaged","wrong","slow",
    "refund","return","defective","misleading","waste","avoid","suspicious",
    "trash","garbage","junk","overpriced","late","missing","incomplete","lie"
}

def analyze_sentiment(text: str) -> str:
    words = [w.strip(".,!?") for w in text.lower().split()]
    pos   = sum(1 for w in words if w in POSITIVE_WORDS)
    neg   = sum(1 for w in words if w in NEGATIVE_WORDS)
    if pos > neg:  return "positive"
    if neg > pos:  return "negative"
    return "neutral"


# ═══════════════════════════════════════════
#  ROUTE 1 — BARCODE VERIFICATION
# ═══════════════════════════════════════════
@app.route("/verify_barcode", methods=["GET"])
def verify_barcode():
    barcode = request.args.get("barcode", "").strip()
    if not barcode:
        return jsonify({"error": "No barcode provided"}), 400

    products = load_json(PRODUCTS_FILE)
    structure = check_barcode_structure(barcode)

    if barcode in products:
        product = products[barcode]

        if product.get("flagged", False):
            return jsonify({
                "verified":      False,
                "barcode_score": 20,
                "message":       "Flagged — potential counterfeit barcode",
                "product":       product,
                "barcode":       barcode,
                "format":        structure["format"],
                "checksum_valid":structure["checksum_valid"]
            })

        return jsonify({
            "verified":      True,
            "barcode_score": 90,
            "message":       "Verified — found in product registry",
            "product":       product,
            "barcode":       barcode,
            "format":        structure["format"],
            "checksum_valid":structure["checksum_valid"]
        })

    # Not in DB — score based on structural validity
    db_score = 0    # not in DB penalty
    total_score = max(0, min(50, structure["structural_score"] + db_score))

    return jsonify({
        "verified":      False,
        "barcode_score": total_score,
        "message":       "Not found in product registry",
        "product":       None,
        "barcode":       barcode,
        "format":        structure["format"],
        "checksum_valid":structure["checksum_valid"]
    })


# ═══════════════════════════════════════════
#  ROUTE 2 — REVIEW SENTIMENT
# ═══════════════════════════════════════════
@app.route("/analyze_reviews", methods=["POST"])
def analyze_reviews():
    data    = request.get_json()
    reviews = data.get("reviews", [])

    if not reviews:
        return jsonify({"review_score": 50, "positive_pct": 50, "negative_pct": 50,
                        "total": 0, "positive": 0, "negative": 0})

    sentiments = [analyze_sentiment(r) for r in reviews]
    pos     = sentiments.count("positive")
    neg     = sentiments.count("negative")
    neutral = sentiments.count("neutral")
    total   = len(sentiments)

    pos_pct      = round((pos / total) * 100)
    neg_pct      = round((neg / total) * 100)
    review_score = min(100, max(0, round(20 + pos_pct * 0.8)))

    return jsonify({
        "review_score": review_score,
        "positive_pct": pos_pct,
        "negative_pct": neg_pct,
        "total": total,
        "positive": pos,
        "negative": neg,
        "neutral": neutral,
        "sentiments": sentiments
    })


# ═══════════════════════════════════════════
#  ROUTE 3 — SELLER TRUST SCORE
# ═══════════════════════════════════════════
@app.route("/seller_score", methods=["POST"])
def seller_score():
    data        = request.get_json()
    rating      = float(data.get("rating", 0))
    complaints  = int(data.get("complaints", 0))
    return_rate = float(data.get("return_rate", 0))
    seller_name = data.get("seller_name", "Unknown")

    rating_score   = (rating / 5) * 40
    complaint_score = max(0, 40 - complaints * 2)
    return_score   = max(0, 20 - return_rate * 0.5)
    total = min(100, max(0, round(rating_score + complaint_score + return_score)))

    trust_level = "Trusted" if total >= 70 else ("Moderate" if total >= 40 else "Low Trust")

    return jsonify({
        "seller_score": total,
        "trust_level":  trust_level,
        "seller_name":  seller_name,
        "breakdown": {
            "rating_score":    round(rating_score),
            "complaint_score": round(complaint_score),
            "return_score":    round(return_score)
        }
    })


# ═══════════════════════════════════════════
#  ROUTE 4 — USER REPORT
# ═══════════════════════════════════════════
@app.route("/submit_report", methods=["POST"])
def submit_report():
    data = request.get_json()
    product_id  = data.get("product_id", "UNKNOWN")
    issue_type  = data.get("issue_type", "other")
    description = data.get("description", "")

    all_reports = load_json(REPORTS_FILE)
    if not isinstance(all_reports, list):
        all_reports = []

    report_id  = "RPT-" + str(uuid.uuid4())[:6].upper()
    new_report = {
        "report_id":   report_id,
        "product_id":  product_id,
        "issue_type":  issue_type,
        "description": description,
        "timestamp":   datetime.now().isoformat()
    }
    all_reports.append(new_report)
    save_json(REPORTS_FILE, all_reports)

    product_reports = [r for r in all_reports if r.get("product_id") == product_id]
    report_count    = len(product_reports)
    report_penalty  = min(40, report_count * 15)

    return jsonify({
        "success":        True,
        "report_id":      report_id,
        "report_count":   report_count,
        "report_penalty": report_penalty,
        "message":        "Report submitted successfully"
    })


# ═══════════════════════════════════════════
#  ROUTE 5 — SAVE FINAL RESULT
# ═══════════════════════════════════════════
@app.route("/save_result", methods=["POST"])
def save_result():
    data = request.get_json()

    all_results = load_json(RESULTS_FILE)
    if not isinstance(all_results, list):
        all_results = []

    bs = data.get("barcode_score", 0)
    rs = data.get("review_score",  50)
    ss = data.get("seller_score",  50)
    rp = data.get("report_penalty", 0)
    rf = 100 - rp

    final = min(100, max(0, round(bs * 0.45 + rs * 0.25 + ss * 0.15 + rf * 0.15)))
    verdict = "Genuine" if final >= 80 else ("Suspicious" if final >= 50 else "Fake")

    record_id = "REC-" + str(uuid.uuid4())[:8].upper()
    record = {
        "record_id":     record_id,
        "product_id":    data.get("product_id"),
        "barcode_score": bs,
        "review_score":  rs,
        "seller_score":  ss,
        "report_penalty":rp,
        "final_score":   final,
        "verdict":       verdict,
        "timestamp":     data.get("timestamp", datetime.now().isoformat())
    }
    all_results.append(record)
    save_json(RESULTS_FILE, all_results)

    return jsonify({
        "success":     True,
        "record_id":   record_id,
        "final_score": final,
        "verdict":     verdict
    })


# ─── HEALTH CHECK ──────────────────────────────────
@app.route("/", methods=["GET"])
def index():
    return jsonify({"status": "AuthentiCheck v2 (Barcode Edition) running ✅"})


if __name__ == "__main__":
    print("=" * 55)
    print("  AuthentiCheck v2 — Barcode Edition")
    print("  Backend URL : http://127.0.0.1:5000")
    print("=" * 55)
    app.run(debug=True, port=5000)