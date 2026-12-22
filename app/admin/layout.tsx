"use client";
import { useSession, signOut } from "next-auth/react";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import Providers from "@/components/Providers";
import { PortalIcon } from "@/components/portal/PortalWorkspace";
import { canAccessPortalPreview } from "@/lib/portal/access";
import { adminSections } from "@/components/admin/navigation";
import { AdminFeedback } from "@/components/admin/AdminTools";
import "./admin.css";
import "@/components/admin/workspace-brand.css";
import "@/components/brand/workspace-theme.css";
import "@/components/admin/admin-readable.css";

export default function AdminLayout({children}: {children: React.ReactNode}) {
  return <Providers><Workspace>{children}</Workspace></Providers>;
}

function Workspace({children}: {children: React.ReactNode}) {
  const {data: session, status} = useSession();
  const router = useRouter();
  const pathname = usePathname() || '/admin';
  const [open, setOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const current = adminSections.flatMap(s => s.items).filter(i => pathname === i.href || (i.href !== '/admin' && pathname.startsWith(i.href + '/'))).at(-1);
  useEffect(() => { if(status === 'unauthenticated' && pathname !== '/admin/login') router.replace('/admin/login'); }, [status, pathname, router]);
  useEffect(() => { setOpen(false); setQuery(''); }, [pathname]);
  // Press / to jump to a section from anywhere that isn't a form field.
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      event.preventDefault();
      if (window.matchMedia('(max-width: 768px)').matches) {
        setOpen(true);
        requestAnimationFrame(() => menu.current?.querySelector('input')?.focus());
      } else {
        sidebar.current?.querySelector('input')?.focus();
      }
    };
    document.addEventListener('keydown', focus);
    return () => document.removeEventListener('keydown', focus);
  }, []);
  useEffect(() => {
    if(open) menu.current?.showModal(); else menu.current?.close();
    if(!open) return;
    const old = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => {document.body.style.overflow = old;};
  }, [open]);
  if(pathname === '/admin/login') return <>{children}</>;
  if(status === 'loading') return <div className="admin-loading" role="status">Opening your workspace…</div>;
  if(!session) return null;
  const navigation = <>
    <Link className="workspace-brand" href="/admin" onClick={() => setOpen(false)} aria-label="Senior By Design workspace overview"><Image src="/images/sbd-logo-transparent.png" alt="" width={150} height={52} priority /><span>SOUL WARMING INTERIORS</span></Link>
    <div className="workspace-label">WEBSITE WORKSPACE</div>
    <label className="workspace-nav-search"><span className="sr-only">Find a section</span><input type="search" placeholder="Find a section… ( / )" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
      if (e.key === 'Escape') { setQuery(''); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const first = adminSections.flatMap(s => s.items).find(i => (i.href !== '/admin/users' || session.user?.role === 'admin') && (i.label + ' ' + i.description).toLowerCase().includes(query.toLowerCase()));
      if (first && query.trim()) { setOpen(false); router.push(first.href); }
    }} /></label>
    <nav aria-label="Site management">{adminSections.map(section => {
      const items = section.items.filter(i => (i.href !== '/admin/users' || session.user?.role === 'admin') && (i.label + ' ' + i.description).toLowerCase().includes(query.toLowerCase()));
      return items.length > 0 && <div className="workspace-nav-group" key={section.label}><p>{section.label}</p>{items.map(item => <Link prefetch={false} key={item.href} href={item.href} className={`workspace-nav-link ${current?.href === item.href ? 'active' : ''}`} aria-current={current?.href === item.href ? 'page' : undefined} onClick={() => setOpen(false)}><PortalIcon name={item.icon} size={19} />{item.label}</Link>)}</div>;
    })}</nav>
    <div className="workspace-sidebar-footer">{canAccessPortalPreview(session.user) && <Link className="workspace-portal-link" href="/portal">Client portal <span aria-hidden="true">→</span></Link>}<span className="workspace-account">{session.user?.email}</span><button className="workspace-signout" onClick={() => signOut({callbackUrl:'/admin/login'})}>Sign out</button></div>
  </>;
  return <AdminFeedback><div className="admin-workspace">
    <a className="workspace-skip" href="#admin-content">Skip to content</a>
    <aside ref={sidebar} className="workspace-sidebar">{navigation}</aside>
    <dialog ref={menu} className="workspace-mobile-menu" onCancel={() => setOpen(false)}><button className="workspace-close" aria-label="Close navigation" onClick={() => setOpen(false)}>×</button>{navigation}</dialog>
    <div className="workspace-body"><header className="workspace-topbar"><button className="workspace-menu-button" aria-label="Open navigation" aria-expanded={open} onClick={() => setOpen(true)}><PortalIcon name="menu" /></button>
      <Link className="workspace-mobile-logo" href="/admin" aria-label="Workspace overview"><Image src="/images/sbd-logo-transparent.png" alt="Senior By Design" width={88} height={30} /></Link>
      <div className="workspace-breadcrumb"><Link href="/admin">Workspace</Link><span>/</span><strong>{current?.label || 'Editor'}</strong></div><a href="/" target="_blank" rel="noopener noreferrer">Live site</a><Link className="portal-avatar" href="/account/change" aria-label="Account and password">{(session.user?.email || 'SBD').slice(0, 2).toUpperCase()}</Link></header>
    <main id="admin-content" className="admin-content">{pathname !== '/admin' && <div className="workspace-context"><span>SENIOR BY DESIGN / {current?.label?.toUpperCase() || 'EDITOR'}</span><p>{current?.description}</p></div>}{children}</main>
    <footer className="workspace-footer"><span>SENIOR BY DESIGN</span><span>Thoughtful spaces. Lasting partnerships.</span></footer></div>
  </div></AdminFeedback>;
}
