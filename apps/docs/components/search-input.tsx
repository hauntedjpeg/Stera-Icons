"use client";

import { Suspense, useRef, type KeyboardEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { useSearchQuery, useSetSearchQuery } from "@/components/search-provider";
import { VariantMenu } from "@/components/variant-menu";
import { SiSearch, SiX } from "stera-icons";

export function SearchInput() {
  const query = useSearchQuery();
  const setQuery = useSetSearchQuery();
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const pathname = usePathname();

  // Only the gallery shows results, and it filters as you type. On any other
  // page, Enter opens it; the query is already shared through SearchProvider
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter while composing (e.g. Japanese input) confirms the text instead
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    if (pathname === "/" || !query.trim()) return;
    // Keep the variant picked in the menu below. Read from the URL here because
    // useSearchParams would need a Suspense boundary around the whole input
    const variant = new URLSearchParams(window.location.search).get("variant");
    router.push(variant ? `/?${new URLSearchParams({ variant })}` : "/");
  };

  return (
    <InputGroup className="w-56 sm:w-72 rounded-full glass inset-ring-alpha-1 shadow-none transition-colors has-[[data-slot=input-group-control]:focus-visible]:ring-0 has-[[data-slot=input-group-control]:focus-visible]:bg-alpha-3">
      {/* Fixed-width slot so swapping the icon for the clear button never shifts the input text */}
      <InputGroupAddon className="w-11 justify-center pl-0! has-[>button]:ml-0 [&>svg]:text-text">
        {query ? (
          <InputGroupButton
            variant="ghost"
            size="icon-sm"
            className="rounded-full hover:bg-surface-muted-hover"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            <SiX />
          </InputGroupButton>
        ) : (
          <SiSearch />
        )}
      </InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        type="text"
        size="lg"
        className="pl-0!"
        aria-label="Search icons"
        placeholder="Search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        enterKeyHint="search"
      />
      <InputGroupAddon align="inline-end" className="pr-1.5!">
        {/* useIconVariant reads useSearchParams, so the menu needs a Suspense
            boundary. The fallback reserves the same space to avoid a layout shift */}
        <Suspense
          fallback={
            <InputGroupButton
              variant="ghost"
              size="icon-sm"
              className="rounded-full"
              disabled
              aria-hidden
            />
          }
        >
          <VariantMenu />
        </Suspense>
      </InputGroupAddon>
    </InputGroup>
  );
}
