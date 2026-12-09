import Link from "next/link";
import type { ComponentProps } from "react";
export function previewHref(href: string): string {
 // V2 is now the public site. Normalize old preview links without changing external or private URLs.
 const target = href.replace(/^\/v2(?=\/|$|[?#])/, '');
 return target === href ? href : target.startsWith('/') ? target : '/' + target;
}
export default function PreviewLink({href,...props}: ComponentProps<typeof Link>) {
 const target = typeof href === 'string' ? previewHref(href) : {...href, pathname: href.pathname ? previewHref(href.pathname) : href.pathname};
 return <Link {...props} href={target}/>;
}
