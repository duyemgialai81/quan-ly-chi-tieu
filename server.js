const express = require('express');
const mysql = require('mysql2');
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');

// ============================================
// 1. CẤU HÌNH BẢO MẬT (CREDENTIALS)
// ============================================
let creds;
try {
    if (process.env.GOOGLE_CREDENTIALS) {
        // Chạy trên Render: Đọc từ Environment Variable
        creds = JSON.parse(process.env.GOOGLE_CREDENTIALS);
    } else {
        // Chạy ở Local: Đọc từ file credentials.json
        creds = require('./credentials.json');
    }
} catch (error) {
    console.error("❌ LỖI: Không tìm thấy thông tin xác thực Google!");
}

const app = express();
app.use(express.json());
app.use(express.static('public'));

// ============================================
// 2. KẾT NỐI GOOGLE SHEETS
// ============================================
const SPREADSHEET_ID = '1hcSgmuxYu9Nbjs-6QadQ5bRf0akSHhWbnUzk5l3K0N4';
const serviceAccountAuth = new JWT({
    email: creds?.client_email,
    key: creds?.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const doc = new GoogleSpreadsheet(SPREADSHEET_ID, serviceAccountAuth);

async function initSheet() {
    try {
        await doc.loadInfo();
        console.log("✅ Đã kết nối Google Sheet: " + doc.title);
    } catch (err) {
        console.error("❌ Lỗi Sheet: Hãy Share file cho email " + creds?.client_email);
    }
}
initSheet();

// ============================================
// 3. KẾT NỐI MYSQL (Hỗ trợ cả Local và Online)
// ============================================
const db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'roy3435', 
    database: process.env.DB_NAME || 'appchitieu',
    port: process.env.DB_PORT || 3306,
    timezone: '+07:00',
    dateStrings: true
});

// ============================================
// 4. API - LẤY DỮ LIỆU (GET)
// ============================================
app.get('/api/expenses', async (req, res) => {
    try {
        const [rows] = await db.promise().query(`
            SELECT id, stt, tien_nha, nap_dien_thoai, nap_game, tien_onus, 
            tien_cafe, an_dem, tien_an, DATE_FORMAT(ngay, '%Y-%m-%d') as ngay,
            tong_theo_ngay FROM chi_tieu ORDER BY ngay DESC
        `);
        res.json({ success: true, expenses: rows });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================
// 5. API - TẠO MỚI (POST)
// ============================================
app.post('/api/save', async (req, res) => {
    const d = req.body;
    const ngayNhap = d.ngay;

    try {
        const [existing] = await db.promise().query('SELECT * FROM chi_tieu WHERE ngay = ?', [ngayNhap]);
        if (existing.length > 0) return res.status(400).json({ success: false, error: 'Ngày này đã tồn tại!' });

        const [sttRows] = await db.promise().query('SELECT MAX(stt) as maxSTT FROM chi_tieu');
        const nextSTT = (Number(sttRows[0].maxSTT) || 0) + 1;

        const fields = [
            Number(d.tienNha)||0, Number(d.napDT)||0, Number(d.napGame)||0,
            Number(d.tienOnus)||0, Number(d.cafe)||0, Number(d.anDem)||0, Number(d.tienAn)||0
        ];
        const tongTheoNgay = fields.reduce((a, b) => a + b, 0);

        // Lưu vào MySQL
        await db.promise().query(
            `INSERT INTO chi_tieu (stt, tien_nha, nap_dien_thoai, nap_game, tien_onus, tien_cafe, an_dem, tien_an, ngay, tong_theo_ngay) 
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [nextSTT, ...fields, ngayNhap, tongTheoNgay]
        );

        // Lưu vào Google Sheets
        const sheet = doc.sheetsByIndex[0];
        await sheet.addRow({
            'STT': nextSTT, 'Tiền Nhà': fields[0], 'Tiền Nạp Điện Thoại': fields[1], 'Tiền Nạp Game': fields[2],
            'Tiền Onus': fields[3], 'Tiền cafe': fields[4], 'Tiền ăn đêm': fields[5], 'Tiền Ăn': fields[6],
            'Ngày': ngayNhap, 'Tổng Tiền Theo Ngày': tongTheoNgay
        });

        res.json({ success: true, message: 'Lưu thành công!' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================
// 6. API - CỘNG DỒN (PUT)
// ============================================
app.put('/api/update', async (req, res) => {
    const d = req.body;
    const ngayNhap = d.ngay;

    try {
        const [existing] = await db.promise().query('SELECT * FROM chi_tieu WHERE ngay = ?', [ngayNhap]);
        if (existing.length === 0) return res.status(404).json({ success: false, error: 'Ngày không tồn tại!' });

        const old = existing[0];
        const newData = {
            tien_nha: Number(old.tien_nha) + (Number(d.tienNha) || 0),
            nap_dien_thoai: Number(old.nap_dien_thoai) + (Number(d.napDT) || 0),
            nap_game: Number(old.nap_game) + (Number(d.napGame) || 0),
            tien_onus: Number(old.tien_onus) + (Number(d.tienOnus) || 0),
            tien_cafe: Number(old.tien_cafe) + (Number(d.cafe) || 0),
            an_dem: Number(old.an_dem) + (Number(d.anDem) || 0),
            tien_an: Number(old.tien_an) + (Number(d.tienAn) || 0)
        };
        const tongMoi = Object.values(newData).reduce((a, b) => a + b, 0);

        // Cập nhật MySQL
        await db.promise().query(
            `UPDATE chi_tieu SET tien_nha=?, nap_dien_thoai=?, nap_game=?, tien_onus=?, 
             tien_cafe=?, an_dem=?, tien_an=?, tong_theo_ngay=? WHERE ngay=?`,
            [...Object.values(newData), tongMoi, ngayNhap]
        );

        // Cập nhật Google Sheets
        const sheet = doc.sheetsByIndex[0];
        const rows = await sheet.getRows();
        const targetRow = rows.find(r => r.get('Ngày') === ngayNhap);
        if (targetRow) {
            targetRow.assign({
                'Tiền Nhà': newData.tien_nha, 'Tiền Nạp Điện Thoại': newData.nap_dien_thoai,
                'Tiền Nạp Game': newData.nap_game, 'Tiền Onus': newData.tien_onus,
                'Tiền cafe': newData.tien_cafe, 'Tiền ăn đêm': newData.an_dem,
                'Tiền Ăn': newData.tien_an, 'Tổng Tiền Theo Ngày': tongMoi
            });
            await targetRow.save();
        }

        res.json({ success: true, message: 'Cập nhật thành công!' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================
// 7. API - XÓA (DELETE)
// ============================================
app.delete('/api/delete/:id', async (req, res) => {
    try {
        const [rows] = await db.promise().query('SELECT ngay FROM chi_tieu WHERE id = ?', [req.params.id]);
        if (rows.length === 0) return res.status(404).json({ success: false, error: 'Không tìm thấy ID' });

        const ngayXoa = rows[0].ngay;
        await db.promise().query('DELETE FROM chi_tieu WHERE id = ?', [req.params.id]);

        const sheet = doc.sheetsByIndex[0];
        const sheetRows = await sheet.getRows();
        const targetRow = sheetRows.find(r => r.get('Ngày') === ngayXoa);
        if (targetRow) await targetRow.delete();

        res.json({ success: true, message: 'Xóa thành công!' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================
// 8. KHỞI CHẠY SERVER
// ============================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server đang chạy tại: http://localhost:${PORT}`);
});