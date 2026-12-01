import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Basil & Brass RSVP Headcount', description: 'Upload a guest roster; get a reliable headcount and dietary summary by email.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
