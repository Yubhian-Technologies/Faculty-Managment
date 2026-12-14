"use client";

import { MyAccountProfileEditPage } from "@/components/shared/MyAccountProfileEditPage";

export default function DeputyChiefWardenProfileEditPage() {
  return (
    <MyAccountProfileEditPage
      basePath="/deputy-chief-warden/profile"
      fetchEndpoint="/api/location/users/me"
      patchEndpoint="/api/location/users/me"
    />
  );
}
