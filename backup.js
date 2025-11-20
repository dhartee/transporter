/* ==========================================
   BACKUP & RESTORE MODULE (V1.1 - Typo Fix)
   ========================================== */

document.addEventListener('DOMContentLoaded', () => {

    // --- Helper 1: JSON फ़ाइल डाउनलोड करने के लिए ---
    function downloadJSON(data, filename) {
        // JSON को सुन्दर, पढ़ने लायक फॉर्मेट में बदलें
        const jsonStr = JSON.stringify(data, null, 2); 
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click(); // tự động click
        document.body.removeChild(a);
        
       
        URL.revokeObjectURL(url);
    }

    // --- Helper 2: Firestore Batch को Commit करने के लिए ---
    async function commitBatch(batch) {
        await batch.commit();
        return window.db.batch(); // एक नया, खाली batch लौटाएँ
    }

    /* ==========================================
       1. BACKUP FUNCTION
       ========================================== */
    const btnBackup = document.getElementById('btn-backup-all');

    if (btnBackup) {
        btnBackup.addEventListener('click', async () => {
            
            // जाँच करें कि यूजर लॉग इन है या नहीं
            if (!window.CURRENT_CLIENT_ID || !window.db) {
                // app.js से ग्लोबल toast फ़ंक्शन का इस्तेमाल करें
                return window.toast("Please log in first.", "error");
            }

            const clientId = window.CURRENT_CLIENT_ID;
            const db = window.db;
            
            btnBackup.disabled = true;
            btnBackup.textContent = "Backing up...";
            window.toast("Starting backup... This may take a moment.", "info");

            try {
                const backupData = {};
                // वे सभी collections जिनका बैकअप लेना है
                const collectionsToBackup = [
                    'consignors', 'consignees', 'lrs', 'invoices', 
                    'expenses', 'vehicles', 'driver_ledger'
                ];
                
                // 1. सभी collection का डेटा एक साथ Fetch करें
                const collectionPromises = collectionsToBackup.map(async (col) => {
                    const snap = await db.collection(col).where("clientId", "==", clientId).get();
                    return { name: col, data: snap.docs.map(doc => doc.data()) };
                });
                
                const results = await Promise.all(collectionPromises);
                results.forEach(res => {
                    backupData[res.name] = res.data;
                });

                // 2. Settings और Counters का डेटा Fetch करें
                const companyDoc = await db.collection('company').doc(clientId).get();
                if (companyDoc.exists) backupData.company = companyDoc.data();

                const countersDoc = await db.collection('counters').doc(clientId).get();
                if (countersDoc.exists) backupData.counters = countersDoc.data();
                
                // 3. फ़ाइल बनाएँ और डाउनलोड करें
                const dateStr = new Date().toISOString().slice(0, 10);
                const filename = `transporter-backup-${clientId}-${dateStr}.json`;
                downloadJSON(backupData, filename);
                
                window.toast("Backup successful! File downloaded.", "success");

            } catch (err) {
                console.error("Backup Error:", err);
                window.toast(`Backup failed: ${err.message}`, "error");
            } finally {
                btnBackup.disabled = false;
                btnBackup.textContent = "Full Backup";
            }
        });
    }

    /* ==========================================
       2. RESTORE (IMPORT) FUNCTION
       ========================================== */
    const fileInputRestore = document.getElementById('file-restore-input'); 
    
    if (fileInputRestore) {
        fileInputRestore.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            // जाँच करें कि यूजर लॉग इन है
            if (!window.CURRENT_CLIENT_ID || !window.db) {
                return window.toast("Please log in first.", "error");
            }

            // रिस्टोर करने से पहले कन्फर्म करें
            const confirmMsg = "WARNING:\nयह बैकअप फ़ाइल से सभी डेटा को IMPORT करेगा।\n\n" +
                             "- यह मौजूदा LR/Invoice/Party को DELETE नहीं करेगा।\n" +
                             "- यह सिर्फ़ Company Settings और LR Counters को OVERWRITE करेगा।\n\n" +
                             "क्या आप वाकई डेटा इम्पोर्ट करना चाहते हैं?";
            
            if (!confirm(confirmMsg)) {
                fileInputRestore.value = ""; // फ़ाइल इनपुट को खाली करें
                return;
            }
            
            const reader = new FileReader();
            reader.onload = async (event) => {
                let backupData;
                try {
                    // JSON फ़ाइल को पढ़ने का प्रयास करें
                    backupData = JSON.parse(event.target.result);
                } catch (err) {
                    return window.toast("Restore failed: Invalid JSON file.", "error");
                }

                window.toast("Restoring data... Please wait.", "info");
                
                const clientId = window.CURRENT_CLIENT_ID;
                const db = window.db;
                let batch = db.batch();
                let opCount = 0; // एक बैच में अधिकतम 500 ऑपरेशन हो सकते हैं

                try {
                    const collectionsToRestore = [
                        'consignors', 'consignees', 'lrs', 'invoices', 
                        'expenses', 'vehicles', 'driver_ledger'
                    ];

                    for (const colName of collectionsToRestore) {
                        const items = backupData[colName] || [];
                        console.log(`Restoring ${items.length} items to ${colName}...`);

                        for (const item of items) {
                            // सेफ्टी चेक: सुनिश्चित करें कि डेटा इसी क्लाइंट का है
                            if (item.clientId !== clientId) {
                                console.warn(`Skipping item in ${colName}: Invalid clientId.`);
                                continue;
                            }
                            
                            // एक नया doc ref बनाएँ और उसे बैच में जोड़ें
                            const docRef = db.collection(colName).doc();
                            batch.set(docRef, item);
                            opCount++;

                            // हर 499 ऑपरेशन पर बैच को commit करें
                            if (opCount >= 499) {
                                await commitBatch(batch);
                                batch = db.batch(); // नया बैच शुरू करें
                                opCount = 0;
                            }
                        }
                    }
                    
                    // Settings और Counters को Overwrite करें
                    if (backupData.company) {
                        batch.set(db.collection('company').doc(clientId), backupData.company);
                        opCount++;
                    }
                    if (backupData.counters) {
                        batch.set(db.collection('counters').doc(clientId), backupData.counters);
                        opCount++;
                    }

                    // बचे हुए ऑपरेशन्स को Commit करें
                    if (opCount > 0) {
                        await batch.commit();
                    }
                    
                    window.toast("Restore successful! Reloading data...", "success");
                    
                    // ऐप का सारा डेटा रीलोड करें
                    if (typeof window.loadAllClientData === 'function') {
                        // app.js से ग्लोबल फ़ंक्शन को कॉल करें
                        window.loadAllClientData();
                    } else {
                        location.reload(); // Fallback
                    }

                } catch (err) {
                    console.error("Restore Error:", err);
                    window.toast(`Restore failed: ${err.message}`, "error");
                } finally {
                    fileInputRestore.value = ""; // फ़ाइल इनपुट को साफ़ करें
                }
            };
            reader.readAsText(file);
        });
    }
});