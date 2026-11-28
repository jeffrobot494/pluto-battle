/** A 44px touch target shared by deployment and the live battle. */
export function squadGoButton(label: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'squad-go';
  button.setAttribute('aria-label', label);
  button.innerHTML = '<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></span>';
  return button;
}
