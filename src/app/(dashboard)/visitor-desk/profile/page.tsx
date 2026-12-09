"use client";

import { MyAccountProfileView } from "@/components/shared/MyAccountProfileView";

export default function VisitorDeskProfilePage() {
  return (
    <MyAccountProfileView
      basePath="/visitor-desk/profile"
      fetchEndpoint="/api/location/users/me"
      photoEndpoint="/api/location/users/me/photo"
    />
  );
}
