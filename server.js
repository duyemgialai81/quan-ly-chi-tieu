const express = require('express');
const mysql = require('mysql2');
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const creds = require('./credentials.json');

const app = express();
app.use(express.json());
app.use(express.static('public'));

// Cấu hình Google Sheets
const SPREADSHEET_ID = '1hcSgmuxYu9Nbjs-6QadQ5bRf0akSHhWbnUzk5l3K0N4';
const serviceAccountAuth = new JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const doc = new GoogleSpreadsheet(SPREADSHEET_ID, serviceAccountAuth);

async function initSheet() {
    try {
        await doc.loadInfo();
        console.log("Đã kết nối Google Sheet: " + doc.title);
    } catch (err) {
        console.error("Lỗi Sheet: Hãy Share file cho email " + creds.client_email);
    }
}
initSheet();

const db = mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: 'roy3435', 
    database: 'appchitieu',
    port: 3306,
    timezone: '+07:00',  // Vietnam timezone
    dateStrings: true     // Return dates as strings, not Date objects
});

// ============================================
// GET - LẤY TẤT CẢ DỮ LIỆU CHI TIÊU
// ============================================
app.get('/api/expenses', async (req, res) => {
    try {
        // Dùng DATE_FORMAT để bắt buộc trả về string YYYY-MM-DD thuần túy
        const [rows] = await db.promise().query(`
            SELECT 
                id, 
                stt, 
                tien_nha, 
                nap_dien_thoai, 
                nap_game, 
                tien_onus, 
                tien_cafe, 
                an_dem, 
                tien_an, 
                DATE_FORMAT(ngay, '%Y-%m-%d') as ngay,
                tong_theo_ngay,
                tong_tat_ca
            FROM chi_tieu 
            ORDER BY ngay DESC
        `);
        res.json({ success: true, expenses: rows });
    } catch (err) {
        console.error("LỖI GET:", err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================
// POST - TẠO MỚI CHI TIÊU CHO NGÀY MỚI (1 lần/ngày)
// ============================================
app.post('/api/save', async (req, res) => {
    const d = req.body;
    const ngayNhap = d.ngay;

    const addNha = Number(d.tienNha) || 0;
    const addDT = Number(d.napDT) || 0;
    const addGame = Number(d.napGame) || 0;
    const addOnus = Number(d.tienOnus) || 0;
    const addCafe = Number(d.cafe) || 0;
    const addAnDem = Number(d.anDem) || 0;
    const addAn = Number(d.tienAn) || 0;

    try {
        // Kiểm tra xem ngày này đã tồn tại chưa
        const [existingRows] = await db.promise().query(
            'SELECT * FROM chi_tieu WHERE ngay = ?', [ngayNhap]
        );

        if (existingRows.length > 0) {
            return res.status(400).json({ 
                success: false, 
                error: 'Ngày này đã tồn tại! Vui lòng dùng PUT để cập nhật thêm chi tiêu.' 
            });
        }

        // Tạo mới dòng cho ngày này
        const [sttRows] = await db.promise().query('SELECT MAX(stt) as maxSTT FROM chi_tieu');
        const nextSTT = (Number(sttRows[0].maxSTT) || 0) + 1;
        const tongTheoNgay = addNha + addDT + addGame + addOnus + addCafe + addAnDem + addAn;

        await db.promise().query(
            `INSERT INTO chi_tieu (stt, tien_nha, nap_dien_thoai, nap_game, tien_onus, tien_cafe, an_dem, tien_an, ngay, tong_theo_ngay) 
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [nextSTT, addNha, addDT, addGame, addOnus, addCafe, addAnDem, addAn, ngayNhap, tongTheoNgay]
        );

        // Tính tổng lũy kế
        const [totalRows] = await db.promise().query('SELECT SUM(tong_theo_ngay) as total FROM chi_tieu');
        const tongTatCa = totalRows[0].total;
        
        // Thêm vào Google Sheets với cột Tổng Tiền Tất Cả
        const sheet = doc.sheetsByIndex[0];
        await sheet.addRow({
            'STT': nextSTT, 
            'Tiền Nhà': addNha, 
            'Tiền Nạp Điện Thoại': addDT, 
            'Tiền Nạp Game': addGame,
            'Tiền Onus': addOnus, 
            'Tiền cafe': addCafe, 
            'Tiền ăn đêm': addAnDem,
            'Tiền Ăn': addAn, 
            'Ngày': ngayNhap, 
            'Tổng Tiền Theo Ngày': tongTheoNgay,
            'Tổng Tiền Tất Cả': tongTatCa
        });

        res.json({ 
            success: true, 
            message: 'Tạo mới thành công!',
            tongNgay: tongTheoNgay,
            tongTatCa: tongTatCa 
        });

    } catch (err) {
        console.error("LỖI POST:", err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================
// PUT - CỘNG THÊM CHI TIÊU VÀO NGÀY ĐÃ CÓ (nhiều lần/ngày)
// ============================================
app.put('/api/update', async (req, res) => {
    const d = req.body;
    const ngayNhap = d.ngay;

    // CHỈ LẤY GIÁ TRỊ NẾU NGƯỜI DÙNG THỰC SỰ NHẬP (không dùng || 0)
    const addNha = d.tienNha ? Number(d.tienNha) : 0;
    const addDT = d.napDT ? Number(d.napDT) : 0;
    const addGame = d.napGame ? Number(d.napGame) : 0;
    const addOnus = d.tienOnus ? Number(d.tienOnus) : 0;
    const addCafe = d.cafe ? Number(d.cafe) : 0;
    const addAnDem = d.anDem ? Number(d.anDem) : 0;
    const addAn = d.tienAn ? Number(d.tienAn) : 0;

    try {
        // Kiểm tra xem ngày này có tồn tại không
        const [existingRows] = await db.promise().query(
            'SELECT * FROM chi_tieu WHERE ngay = ?', [ngayNhap]
        );

        if (existingRows.length === 0) {
            return res.status(404).json({ 
                success: false, 
                error: 'Ngày này chưa tồn tại! Vui lòng dùng POST để tạo mới.' 
            });
        }

        // Cộng dồn vào dòng cũ
        const old = existingRows[0];
        
        const finalData = {
            stt: old.stt,
            tienNha: Number(old.tien_nha || 0) + addNha,
            napDT: Number(old.nap_dien_thoai || 0) + addDT,
            napGame: Number(old.nap_game || 0) + addGame,
            tienOnus: Number(old.tien_onus || 0) + addOnus,
            cafe: Number(old.tien_cafe || 0) + addCafe,
            anDem: Number(old.an_dem || 0) + addAnDem,
            tienAn: Number(old.tien_an || 0) + addAn
        };

        const tongTheoNgay = finalData.tienNha + finalData.napDT + finalData.napGame + 
                             finalData.tienOnus + finalData.cafe + finalData.anDem + finalData.tienAn;

        // Cập nhật MySQL
        await db.promise().query(
            `UPDATE chi_tieu SET 
            tien_nha=?, nap_dien_thoai=?, nap_game=?, tien_onus=?, 
            tien_cafe=?, an_dem=?, tien_an=?, tong_theo_ngay=? WHERE id=?`,
            [finalData.tienNha, finalData.napDT, finalData.napGame, finalData.tienOnus, 
             finalData.cafe, finalData.anDem, finalData.tienAn, tongTheoNgay, old.id]
        );

        // Cập nhật Google Sheets
        const sheet = doc.sheetsByIndex[0];
        const rows = await sheet.getRows();
        const targetRow = rows.find(r => r.get('Ngày') === ngayNhap);
        
        // Tính tổng lũy kế
        const [totalRows] = await db.promise().query('SELECT SUM(tong_theo_ngay) as total FROM chi_tieu');
        const tongTatCa = totalRows[0].total;
        
        if (targetRow) {
            targetRow.assign({
                'Tiền Nhà': finalData.tienNha, 
                'Tiền Nạp Điện Thoại': finalData.napDT,
                'Tiền Nạp Game': finalData.napGame, 
                'Tiền Onus': finalData.tienOnus,
                'Tiền cafe': finalData.cafe, 
                'Tiền ăn đêm': finalData.anDem,
                'Tiền Ăn': finalData.tienAn, 
                'Tổng Tiền Theo Ngày': tongTheoNgay,
                'Tổng Tiền Tất Cả': tongTatCa
            });
            await targetRow.save();
        }

        res.json({ 
            success: true, 
            message: 'Cộng dồn thành công!',
            tongNgay: tongTheoNgay,
            tongTatCa: tongTatCa 
        });

    } catch (err) {
        console.error("LỖI PUT:", err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================
// DELETE - XÓA CHI TIÊU THEO ID
// ============================================
app.delete('/api/delete/:id', async (req, res) => {
    const id = req.params.id;
    
    try {
        // Lấy thông tin ngày để xóa trong Google Sheets
        const [rows] = await db.promise().query(
            'SELECT ngay FROM chi_tieu WHERE id = ?', [id]
        );
        
        if (rows.length === 0) {
            return res.status(404).json({ 
                success: false, 
                error: 'Không tìm thấy dữ liệu' 
            });
        }
        
        const ngayStr = rows[0].ngay instanceof Date 
            ? rows[0].ngay.toISOString().split('T')[0]
            : rows[0].ngay;
        
        // Xóa trong MySQL
        await db.promise().query('DELETE FROM chi_tieu WHERE id = ?', [id]);
        
        // Xóa trong Google Sheets
        try {
            const sheet = doc.sheetsByIndex[0];
            const sheetRows = await sheet.getRows();
            const targetRow = sheetRows.find(r => r.get('Ngày') === ngayStr);
            if (targetRow) {
                await targetRow.delete();
            }
        } catch (sheetErr) {
            console.warn("Không xóa được trong Sheet:", sheetErr.message);
        }
        
        res.json({ 
            success: true, 
            message: 'Đã xóa thành công!' 
        });
        
    } catch (err) {
        console.error("LỖI DELETE:", err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

app.listen(3000, () => console.log("Server: http://localhost:3000"));