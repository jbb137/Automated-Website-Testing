import type { Page } from 'playwright';
import { DEFAULT_MAX_LINKS_PER_PAGE } from '@sitelens/shared';

export interface ExtractedRawLink {
  rawHref: string;
  text: string;
  rel: string;
  hasDownload: boolean;
}

export interface PageLinksExtraction {
  baseUri: string;
  hasBaseElement: boolean;
  links: ExtractedRawLink[];
  truncated: boolean;
}

/**
 * Extracts <a href> elements and document.baseURI from the live rendered page.
 * Uses a JS string expression because @sitelens/engine intentionally omits the DOM lib.
 */
export async function extractPageLinks(
  page: Page,
  maxLinks: number = DEFAULT_MAX_LINKS_PER_PAGE,
): Promise<PageLinksExtraction> {
  try {
    const result = (await page.evaluate(`(() => {
      const cap = ${Math.max(1, Math.floor(maxLinks))};
      const anchors = document.querySelectorAll('a[href]');
      const links = [];
      const limit = Math.min(anchors.length, cap);
      for (let i = 0; i < limit; i += 1) {
        const el = anchors[i];
        if (!el) continue;
        const rawHref = el.getAttribute('href') || '';
        const text = (el.innerText || el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 160);
        const rel = el.getAttribute('rel') || '';
        const hasDownload = el.hasAttribute('download');
        links.push({ rawHref, text, rel, hasDownload });
      }
      return {
        baseUri: document.baseURI || window.location.href,
        hasBaseElement: Boolean(document.querySelector('base[href]')),
        links,
        truncated: anchors.length > cap,
      };
    })()`)) as PageLinksExtraction;

    return result;
  } catch {
    return {
      baseUri: page.url(),
      hasBaseElement: false,
      links: [],
      truncated: false,
    };
  }
}
