import { CatalogForm } from '@/modules/ui-catalog'

export function CatalogPage() {
  return (
    <main className="mx-auto grid max-w-lg gap-6 px-5 py-12">
      <a href="/" className="text-sm text-primary underline">
        К сервисам
      </a>
      <h1 className="text-screen font-semibold">Каталог компонентов</h1>
      <CatalogForm />
    </main>
  )
}
