"use client";

import { MyAccountProfileEditPage } from "@/components/shared/MyAccountProfileEditPage";

export default function VisitorDeskProfileEditPage() {
  return (
    <MyAccountProfileEditPage
      basePath="/visitor-desk/profile"
      fetchEndpoint="/api/location/users/me"
      patchEndpoint="/api/location/users/me"
    />
  );
}
