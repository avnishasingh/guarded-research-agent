export const metadata = {
  title: "Business Research Agent",
  description: "An AI agent that writes a cited one-page brief on any company.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
