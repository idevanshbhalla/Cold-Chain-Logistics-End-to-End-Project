import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Model output rendered as Markdown. Raw HTML is not rendered (react-markdown default). */
export default function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-ops text-[0.875rem] text-ink-2">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}
