// The banner pop-up the College Office publishes (colleges/{id}/popupBanners).

export type PopupBannerAudience = "ALL" | "STUDENTS" | "STAFF";

export interface PopupBanner {
  id: string;
  title: string;
  imageUrl: string;
  audience: PopupBannerAudience;
  /** Linked to a holiday: the banner shows on that holiday's date, and the two dates below are only its date when saved. */
  holidayId?: string;
  holidayName?: string;
  fromDate: string; // YYYY-MM-DD, IST
  toDate: string;
  active: boolean;
}
