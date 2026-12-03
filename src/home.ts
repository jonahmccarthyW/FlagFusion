import './home.css';

/**
 * Adds the ⌂ Menu button (top left, the same on every page). It links to the main menu;
 * pass onClick to handle it in the page instead (the click is then not followed).
 */
export function addHomeButton(onClick?: () => void): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'home-btn menu-link';
  a.href = './';
  a.title = 'Main menu';
  a.innerHTML = '<span aria-hidden="true">⌂</span> Menu';
  if (onClick)
    a.addEventListener('click', (e) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      onClick();
    });
  document.body.append(a);
  document.body.classList.add('has-home');
  return a;
}
