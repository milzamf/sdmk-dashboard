# Deploy Publik Dashboard Peta

Folder ini bisa di-upload sebagai static website.

Isi minimal:

- `index.html`
- `styles.css`
- `app.js`
- `geojson/kabkot_bivariate_2025.geojson`
- `data/rb-tematik-2025.json`

## Tes lokal

Jalankan `python -m http.server 8000` dari folder ini dan buka [dashboard lokal](http://localhost:8000/).

## Data RB Tematik 2025

Sumber: `Data untuk RB Tematik.xlsx`.

- **Data Air dan Kemiskinan 2025**. Jumlah pelanggan PDAM per jenis dijumlahkan berdasarkan ID kabupaten/kota dari 519 baris KIP di 437 wilayah. Indikator kemiskinan yang identik pada beberapa baris KIP dihitung sekali per wilayah. Sel kosong pada jenis pelanggan berarti jumlahnya tidak tersedia jika seluruh baris wilayah untuk jenis itu kosong.
- **Persentase Air Minum Layak**. Data rumah tangga tersedia untuk 513 dari 514 wilayah. Nilai Lanny Jaya kosong pada sumber. Nama sumber Mahakam Ulu, Mamuju Utara, dan Maluku Tenggara Barat dipadankan dengan Mahakam Hulu, Pasangkayu, dan Kepulauan Tanimbar pada peta.
- Pilihan **Akses PDAM (data awal)** memakai persentase dan kategori dari GeoJSON. Pilihan **Akses air minum layak (RB Tematik)** memakai nilai workbook dan tertil nasional untuk kelas indikator air. Kelas kemiskinan mengikuti GeoJSON.
- Rata-rata di bagian atas memberi bobot yang sama pada setiap kabupaten/kota dengan nilai tersedia. Jumlah pada panel RB Tematik mencakup wilayah terfilter yang memiliki data.

## Opsi Termudah

### Netlify Drop

1. Buka `https://app.netlify.com/drop`
2. Drag-and-drop folder `public_site`
3. Netlify akan memberi URL publik.

### Vercel

1. Buat project baru.
2. Upload/import folder ini.
3. Framework preset: `Other`.
4. Output/static directory: kosongkan/default.

### GitHub Pages

1. Buat repository.
2. Upload isi folder `public_site` ke root repository.
3. Aktifkan `Settings -> Pages -> Deploy from branch`.
4. Pilih branch `main` dan folder `/root`.

## URL untuk Iframe Metabase

Setelah punya URL publik, pakai URL itu di iframe card Metabase.

Contoh:

```text
https://nama-project.netlify.app/
```

Jika Metabase memblokir iframe, tambahkan domain publik tersebut ke `MB_ALLOWED_IFRAME_HOSTS`.
