/* ==========================================
   GSTIN VERIFICATION MODULE (V7 - Robust Pincode Extraction)
   ========================================== */

// 1. अपनी gstincheck.co.in API Key यहाँ पेस्ट करें
// (https://gstincheck.co.in/ पर जाकर फ्री की (key) लें)
const API_KEY = 'c73f81fc4e5f46ccc2f46150e1171b99'; // ★★★ अपनी API Key यहाँ डालें ★★★

// 2. वे सभी GST इनपुट फ़ील्ड्स जिन्हें हम ट्रैक करना चाहते हैं
const gstinInputIds = ['cgor-gst', 'cgee-gst', 'm-cgor-gst', 'm-cgee-gst'];

// 3. API से GST डेटा Fetch करने का मुख्य फ़ंक्शन
async function fetchGSTDetails(gstin) {
    if (!API_KEY || API_KEY === 'YOUR_NEW_API_KEY_HERE') {
        console.error("API Key not set in gst.js");
        // app.js से ग्लोबल toast फ़ंक्शन का इस्तेमाल करें
        if (window.toast) window.toast("GST API Key is not configured.", "error"); 
        return null;
    }
    
    // gstincheck.co.in का API URL
    const url = `https://sheet.gstincheck.co.in/check/${API_KEY}/${gstin}`;
    
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`API Error: ${response.statusText}`);
        }
        const data = await response.json();
        
        // Error handling (यह API 'flag: false' भेजती है)
        if (!data.flag || !data.data) {
            throw new Error(data.message || 'Invalid GSTIN');
        }
        
        return data.data; // सिर्फ़ 'data' ऑब्जेक्ट वापस भेजें
    } catch (err) {
        console.error("Fetch GST Error:", err);
        if (window.toast) window.toast(err.message, "error");
        return null;
    }
}

// 4. API से मिले डेटा को सही फ़ॉर्म में भरने का फ़ंक्शन (FIXED V7)
function populateFormFields(prefix, info) {
    if (!info) return;

    // "Trade Name" (tradeNam) को प्राथमिकता दें
    const partyName = info.tradeNam ? info.tradeNam : info.lgnm;
    
    // === FIX (V7): पता और पिनकोड को 'adr' से निकालें ===
    const fullAddress = info.pradr?.adr || ''; 
    
    let pincode = '';
    let addressWithoutPincode = fullAddress;

    // 6-digit pincode को पते के आखिर से निकालने का प्रयास करें
    const pincodeMatch = fullAddress.match(/,\s*(\d{6})$/); // e.g., ", 370201"
    const pincodeMatchNoComma = fullAddress.match(/\s(\d{6})$/); // e.g., " 370201"

    if (pincodeMatch && pincodeMatch[1]) {
        // केस 1: अगर पिनकोड कॉमा के साथ है (e.g., "... GUJARAT, 370201")
        pincode = pincodeMatch[1];
        addressWithoutPincode = fullAddress.substring(0, pincodeMatch.index); // pincode से पहले का सब
    } else if (pincodeMatchNoComma && pincodeMatchNoComma[1]) {
        // केस 2: अगर पिनकोड बिना कॉमा के है (e.g., "... GUJARAT 370201")
        pincode = pincodeMatchNoComma[1];
        addressWithoutPincode = fullAddress.substring(0, pincodeMatchNoComma.index); // pincode से पहले का सब
    } else if (info.pradr?.pncd) {
        // केस 3: Fallback - अगर API ने 'pncd' फ़ील्ड अलग से दी है
        pincode = info.pradr.pncd;
    }

    // सही फ़ील्ड्स में डेटा भरो
    const nameEl = document.querySelector(`#${prefix}-name`);
    if (nameEl) {
        nameEl.value = (partyName || '').toUpperCase();
    }
    
    const addressEl = document.querySelector(`#${prefix}-address`);
    if (addressEl) {
        // बचे हुए पते को साफ़ करें और भरें
        addressEl.value = addressWithoutPincode.replace(/,\s*$/, '').trim().toUpperCase();
    }
    
    const pinEl = document.querySelector(`#${prefix}-pin`);
    if (pinEl) {
        pinEl.value = pincode || '';
    }
}

// 5. "जासूस" (Event Handler) जो GST फ़ील्ड से बाहर क्लिक करने पर काम करेगा
async function handleGSTBlur(event) {
    const inputEl = event.target;
    const gstin = inputEl.value.trim().toUpperCase();

    if (gstin.length !== 15) {
        if (gstin.length > 0 && window.toast) window.toast('Invalid GSTIN length. Must be 15 digits.', 'error');
        return;
    }

    const formPrefix = inputEl.id.replace('-gst', ''); 
    if (window.toast) window.toast('Fetching GST details...', 'info');

    const taxpayerInfo = await fetchGSTDetails(gstin);
    
    if (taxpayerInfo) {
        populateFormFields(formPrefix, taxpayerInfo);
        if (window.toast) window.toast('Details auto-filled successfully!', 'success');
    }
}

// 6. ऐप लोड होते ही सभी GST फ़ील्ड्स पर 'blur' इवेंट लगा दो
document.addEventListener('DOMContentLoaded', () => {
    gstinInputIds.forEach(id => {
        const element = document.getElementById(id);
        if (element) {
            // 'blur' का मतलब है जब यूज़र उस फ़ील्ड से बाहर क्लिक करता है
            element.addEventListener('blur', handleGSTBlur);
        }
    });
});