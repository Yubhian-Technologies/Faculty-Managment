"use client";

import { FunctionalUnitsHome } from "@/components/functionalUnits/FunctionalUnitsHome";

export default function AdministrationFunctionalUnitsPage() {
  return <FunctionalUnitsHome api="/api/location/functional-units" admin />;
}
