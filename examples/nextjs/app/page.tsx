import Link from 'next/link';

export default function Home() {
  return (
    <main className="home">
      <h1>widget-manager</h1>
      <Link href="/viewer">فتح المستكشف</Link>
    </main>
  );
}
