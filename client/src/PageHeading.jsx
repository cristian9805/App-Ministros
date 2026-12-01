export default function PageHeading({ id, title, children }) {
  return <header className="page-heading"><h1 id={id}>{title}</h1>{children}</header>
}
