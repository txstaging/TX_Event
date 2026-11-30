'use client';
// Routing helpers for screens. Screens import from here (never from next/navigation directly), so the rest of the
// code stays independent of the framework's router API. Thin wrappers over Next.js' App Router.
import NextLink from 'next/link';
import { usePathname, useRouter, useSearchParams as useNextSearchParams, useParams as useNextParams } from 'next/navigation';
import { useCallback, useEffect, useMemo } from 'react';

/** <Link to="/events"> — `to` instead of Next's `href`. */
export function Link({ to, children, ...rest }) {
  return <NextLink href={to} {...rest}>{children}</NextLink>;
}

const isActivePath = (pathname, to, end) => (end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`));

/** Link that knows whether it is the current page. className may be a function ({ isActive }) => string. `end` = exact match. */
export function NavLink({ to, end, className, children, ...rest }) {
  const pathname = usePathname();
  const isActive = isActivePath(pathname, to, end);
  return (
    <NextLink href={to} className={typeof className === 'function' ? className({ isActive }) : className} aria-current={isActive ? 'page' : undefined} {...rest}>
      {typeof children === 'function' ? children({ isActive }) : children}
    </NextLink>
  );
}

// One-shot navigation state (replaces history state): navigate('/x', { state }) → useLocation().state on the next page.
let pendingState;

/** navigate('/path', { replace?: boolean, state? }) · navigate(-1) goes back. */
export function useNavigate() {
  const router = useRouter();
  return useCallback((to, opts = {}) => {
    if (typeof to === 'number') return router.back();
    pendingState = opts.state;
    return opts.replace ? router.replace(to) : router.push(to);
  }, [router]);
}

/** Redirect when rendered. */
export function Navigate({ to, replace = true }) {
  const router = useRouter();
  useEffect(() => { (replace ? router.replace : router.push)(to); }, [router, to, replace]);
  return null;
}

export function useLocation() {
  // Deliberately without the query string: reading it (useSearchParams) would force every page that merely knows its
  // pathname (sidebar, top bar) to render client-side only. Use useSearchParams() where the query matters.
  const pathname = usePathname();
  const state = useMemo(() => pendingState, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  return { pathname, state };
}

export const useParams = () => useNextParams() || {};

/** const [params, setParams] = useSearchParams() — params is a URLSearchParams; setParams(obj | URLSearchParams) updates the URL. */
export function useSearchParams() {
  const params = useNextSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const set = useCallback((next, opts = {}) => {
    const sp = new URLSearchParams(typeof next === 'function' ? next(new URLSearchParams(params?.toString())) : next);
    const qs = sp.toString();
    (opts.replace === false ? router.push : router.replace)(qs ? `${pathname}?${qs}` : pathname);
  }, [params, pathname, router]);
  return [params || new URLSearchParams(), set];
}
