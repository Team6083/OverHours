import { useEffect } from "react";

import { usePaginationContext } from "@chakra-ui/react";

/** Moves to the last page when rows are removed from under the current one; the pagination only reacts to pageSize. */
export function useKeepPageInRange() {
  const { page, totalPages, setPage } = usePaginationContext();
  useEffect(() => {
    if (totalPages > 0 && page > totalPages) setPage(totalPages);
  }, [page, totalPages, setPage]);
}
