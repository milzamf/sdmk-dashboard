# Deploy Publik Dashboard Peta

Folder ini bisa di-upload sebagai static website.

Isi minimal:

- `index.html`
- `styles.css`
- `app.js`
- `geojson/kabkot_bivariate_2025.geojson`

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
