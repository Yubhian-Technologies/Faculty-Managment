"use client";

import { MyAccountProfileView } from "@/components/shared/MyAccountProfileView";

export default function WardenProfilePage() {
  return (
    <MyAccountProfileView
      basePath="/warden/profile"
      fetchEndpoint="/api/location/users/me"
      photoEndpoint="/api/location/users/me/photo"
    />
  );
}
