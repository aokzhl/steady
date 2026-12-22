/**
 * Pasted HTML in the shape the note can hold: the lists of Word, which are paragraphs, as lists,
 * nested lists after the item they are in, and the caption and every row of a table and every line
 * of preformatted text as a line.
 */
export function tidyPasted(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  for (const node of body.querySelectorAll('style, script, title, meta, link')) node.remove()
  for (const block of body.querySelectorAll('pre')) {
    const lines = (block.textContent ?? '').replace(/\n$/, '').split('\n')
    block.replaceWith(
      ...lines.map((line) => {
        const paragraph = body.ownerDocument.createElement('p')
        paragraph.textContent = line
        // Its spaces are a part of the text.
        paragraph.style.whiteSpace = 'pre'
        return paragraph
      }),
    )
  }
  for (const caption of body.querySelectorAll('caption')) {
    const line = body.ownerDocument.createElement('div')
    line.append(...caption.childNodes)
    caption.closest('table')?.before(line)
  }
  for (const row of body.querySelectorAll('tr')) {
    const line = body.ownerDocument.createElement('div')
    for (const cell of row.querySelectorAll(':scope > td, :scope > th'))
      line.append(...cell.childNodes, ' ')
    row.closest('table')?.before(line)
  }
  for (const table of body.querySelectorAll('table')) table.remove()
  wordLists(body)
  // An empty line of Word has a space that does not break.
  for (const paragraph of body.querySelectorAll('p'))
    if (paragraph.textContent?.trim() === '' && !paragraph.querySelector('br'))
      paragraph.textContent = ''
  wordHighlights(body)
  // The inner lists first, so an item takes its place right after the one it was in.
  for (const list of [...body.querySelectorAll(':is(ul, ol) :is(ul, ol)')].reverse()) {
    const items = list.querySelectorAll(':scope > li')
    const parent = list.parentElement?.closest('li, ul, ol')
    // Google Docs puts the inner list beside the items, not into one.
    if (parent?.tagName === 'LI') parent.after(...items)
    else list.before(...items)
    list.remove()
  }
  return body.innerHTML
}

/** Word writes an item as a paragraph with its sign in a span the browser is told to ignore. */
function wordLists(body: HTMLElement) {
  let list = body.ownerDocument.createElement('ul') as HTMLElement
  for (const paragraph of body.querySelectorAll<HTMLElement>('p')) {
    const sign = [...paragraph.querySelectorAll<HTMLElement>('span')].find((span) =>
      /mso-list:\s*ignore/i.test(span.getAttribute('style') ?? ''),
    )
    if (!sign || !/mso-list:/i.test(paragraph.getAttribute('style') ?? '')) continue
    const number = /^\s*(\d+)/.exec(sign.textContent ?? '')?.[1]
    const tag = number ? 'OL' : 'UL'
    if (list.tagName !== tag || paragraph.previousElementSibling !== list) {
      list = body.ownerDocument.createElement(tag)
      if (number) list.setAttribute('start', number)
      paragraph.before(list)
    }
    sign.remove()
    const item = body.ownerDocument.createElement('li')
    item.append(...paragraph.childNodes)
    list.append(item)
    paragraph.remove()
  }
}

/** The marker of Word and Google Docs; the background of a page is not one. */
function wordHighlights(body: HTMLElement) {
  for (const span of body.querySelectorAll<HTMLElement>('span[style*="mso-highlight"]')) {
    const mark = body.ownerDocument.createElement('mark')
    mark.append(...span.childNodes)
    span.append(mark)
  }
}
