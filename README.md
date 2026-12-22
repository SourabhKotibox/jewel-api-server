# Madhu Backend API

Express · MongoDB · JWT · Multer uploads

## Setup
```bash
cd backend
npm install
cp .env.example .env   # if needed
# start MongoDB locally, then:
npm run seed
npm run dev            # http://localhost:5001
```

## Auth (separate portals)

| Portal | Endpoints | Who |
|--------|-----------|-----|
| **Admin** | `POST /api/auth/admin/login` | Staff roles only |
| **Admin** | `POST /api/auth/admin/register` | Superadmin creates staff |
| **User** | `POST /api/auth/user/register` | Customers only |
| **User** | `POST /api/auth/user/login` | Customers only |
| Both | `GET /api/auth/{admin\|user}/me` | JWT profile |

JWT payload includes `portal: "admin" | "user"`.

### Seed accounts
- Admin: `admin@madhujewellery.com` / `admin123`
- Customer: `customer@madhujewellery.com` / `customer123`

## Uploads (Multer)
- `POST /api/upload` — single file, form field `file` (admin JWT). Images, PDF, and video up to **12 MB**.
- `POST /api/upload/multiple` — up to 12 files, form field `files` (same 12 MB limit).
- `POST /api/upload/video` — one product video, form field `file` (admin JWT).
  - MIME: `video/mp4`, `video/webm`, `video/quicktime` (extensions `.mp4`, `.webm`, `.mov`)
  - Max size: **50 MB**
  - `201` JSON: `{ id, url, name, type: "Video", size, absoluteUrl }` (`url` is `/uploads/<file>`)
- Static: `GET /uploads/:filename` (video files are served with `video/mp4`, `video/webm`, or `video/quicktime` and `Accept-Ranges: bytes`)
- Product create/update accepts `images` multipart and a `videos` array of URL strings (JSON array, JSON string, or newline-separated). Omit `videos` to leave existing videos unchanged.
- Category accepts `img` multipart

If nginx (or another reverse proxy) sits in front of this API, set `client_max_body_size` to at least `50m` (for example `60m`) on the EC2 server. The nginx default is `1m`, which rejects video uploads before they reach Node.

## Entity CRUD (admin JWT)
`/api/inventory` `/api/attributes` `/api/invoices` `/api/shipments` `/api/refunds`
`/api/transactions` `/api/coupons` `/api/campaigns` `/api/reviews` `/api/newsletter`
`/api/cms-pages` `/api/faqs` `/api/blog` `/api/taxes` `/api/stores` `/api/testimonials`
`/api/media` `/api/locales` `/api/channels` `/api/roles`
Plus: `/api/products` `/api/orders` `/api/customers` `/api/categories` `/api/settings`

Customer: `GET /api/orders/mine`
