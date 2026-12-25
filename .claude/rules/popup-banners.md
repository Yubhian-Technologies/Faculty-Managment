---
paths:
  - "src/lib/popupBanners/**"
  - "src/components/popupBanners/**"
  - "src/app/api/college/popup-banners/**"
  - "src/app/(dashboard)/college-office/popup-banners/**"
---

# Popup banners (College Office)

- `colleges/{c}/popupBanners/{id}`: title, imageUrl + storage `path`, audience ALL | STUDENTS | STAFF, fromDate / toDate (YYYY-MM-DD, IST), optional holidayId + holidayName, active. Pure rules `lib/popupBanners/rules.ts`.
- A holiday banner shows on the holiday's **current** date only (`runsOn` + `holidayDates`): moving the holiday moves it, deleting it stops it. The holiday's year / branch scope is not applied - the banner's own audience decides.
- College Office > Popup Banners uploads (16:9 checked in the browser, PNG / JPG / WEBP, 3 MB), turns off and deletes.
- `PopupBannerHost` (dashboard layout): once per device per day - localStorage `fms-popup-banner:{id}` holds the coming IST midnight (`lib/popupBanners/seen.ts`), set when shown, not per login.
- `GET .../active` is read by every signed-in person: the banner list is shared per server instance for 60 s.
