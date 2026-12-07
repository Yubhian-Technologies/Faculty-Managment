"use client";

import { MyProfileModuleEditPage } from "@/components/faculty/MyProfileModuleEditPage";

export default function TheatreAdminProfileModuleEditPage() {
  return <MyProfileModuleEditPage basePath="/theatre-admin/profile" patchEndpoint="/api/college/users/me" />;
}
