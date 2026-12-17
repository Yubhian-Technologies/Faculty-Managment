"use client";

import { MyAccountProfileView } from "@/components/shared/MyAccountProfileView";

export default function DeputyChiefWardenProfilePage() {
  return (
    <MyAccountProfileView
      basePath="/deputy-chief-warden/profile"
      fetchEndpoint="/api/location/users/me"
      photoEndpoint="/api/location/users/me/photo"
    />
  );
}
