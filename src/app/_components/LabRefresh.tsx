"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function LabRefresh() {
  const router = useRouter();
  useEffect(() => {
    function refresh() {
      if (!document.hidden) router.refresh();
    }
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}
