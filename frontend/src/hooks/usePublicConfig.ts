import { useQuery } from "@tanstack/react-query";

import { systemApi } from "@/api/endpoints";

/** Public configuration (feature flags, behaviour mode). Re-fetched every 30 s so flag changes show up. */
export function usePublicConfig() {
  return useQuery({
    queryKey: ["config", "public"],
    queryFn: systemApi.publicConfig,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useFeatureFlag(key: string): boolean {
  const { data } = usePublicConfig();
  return data?.settings[key] === true;
}
