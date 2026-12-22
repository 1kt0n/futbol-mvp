export default function AuthLayout({ hero, card, footer }) {
  return (
    <div className="app-page flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-md space-y-5">
        {hero}
        {card}
      </div>
      {footer ? <div className="mt-6 pb-4 text-center text-xs text-white/60">{footer}</div> : null}
    </div>
  );
}
