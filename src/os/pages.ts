import { EDUCATION, PROFILE, SKILLS } from '../data/resume';

export function buildAboutPage(): HTMLElement {
  const root = document.createElement('div');
  root.className = 'sheet';

  // Character sheet header
  const charCard = document.createElement('section');
  charCard.className = 'sheet-card';
  charCard.innerHTML = `
    <h2 class="sheet-h">CHARACTER SHEET — ${PROFILE.name.toUpperCase()}</h2>
    <div class="sheet-kv">
      <span class="sheet-k">CLASS</span><span>${EDUCATION.degree}</span>
      <span class="sheet-k">GUILD</span><span>${EDUCATION.school} (${EDUCATION.location})</span>
      <span class="sheet-k">GPA</span><span>${EDUCATION.gpa}</span>
      <span class="sheet-k">TERM</span><span>${EDUCATION.dates}</span>
    </div>
  `;

  // Awards
  const awardCard = document.createElement('section');
  awardCard.className = 'sheet-card';
  const awardList = EDUCATION.awards.map((a) => `<li>${a}</li>`).join('');
  awardCard.innerHTML = `
    <h2 class="sheet-h">ACHIEVEMENTS &amp; AWARDS</h2>
    <ul class="sheet-list">${awardList}</ul>
  `;

  // Coursework
  const courseCard = document.createElement('section');
  courseCard.className = 'sheet-card';
  const courseSlots = EDUCATION.coursework
    .map(
      (c) =>
        `<div class="inv-slot"><span class="inv-dot"></span><span>${c}</span></div>`
    )
    .join('');
  courseCard.innerHTML = `
    <h2 class="sheet-h">RELEVANT COURSEWORK</h2>
    <div class="inventory-grid">${courseSlots}</div>
    <p style="margin:8px 0 0;color:var(--p-peach);font-size:18px;">${EDUCATION.courseworkNote}</p>
  `;

  // Technical Skills inventory grid (no fake levels)
  const skillCard = document.createElement('section');
  skillCard.className = 'sheet-card';
  const progSlots = SKILLS.programming
    .map(
      (s) =>
        `<div class="inv-slot"><span class="inv-dot"></span><span>${s}</span></div>`
    )
    .join('');
  const toolSlots = SKILLS.tools
    .map(
      (s) =>
        `<div class="inv-slot is-tool"><span class="inv-dot"></span><span>${s}</span></div>`
    )
    .join('');
  skillCard.innerHTML = `
    <h2 class="sheet-h">INVENTORY — PROGRAMMING</h2>
    <div class="inventory-grid">${progSlots}</div>
    <h2 class="sheet-h" style="margin-top:14px;">INVENTORY — TOOLS</h2>
    <div class="inventory-grid">${toolSlots}</div>
  `;

  root.append(charCard, awardCard, courseCard, skillCard);
  return root;
}

export function buildContactPage(): HTMLElement {
  const root = document.createElement('div');
  root.className = 'sheet';

  const card = document.createElement('section');
  card.className = 'sheet-card';
  card.innerHTML = `
    <h2 class="sheet-h">COMM CHANNELS — ${PROFILE.name.toUpperCase()}</h2>
    <p style="margin:0 0 12px;color:var(--p-lgray);">
      ${PROFILE.subtitle} @ ${PROFILE.school} (${PROFILE.location})
    </p>
    <div class="contact-links">
      <div class="contact-row">
        <div>
          <div style="color:var(--p-yellow);font-family:var(--font-head);font-size:9px;">EMAIL</div>
          <a href="mailto:${PROFILE.email}">${PROFILE.email}</a>
        </div>
        <a class="px-btn" href="mailto:${PROFILE.email}" style="text-decoration:none;">SEND MAIL</a>
      </div>
      <div class="contact-row">
        <div>
          <div style="color:var(--p-yellow);font-family:var(--font-head);font-size:9px;">LINKEDIN</div>
          <a href="${PROFILE.linkedinUrl}" target="_blank" rel="noopener noreferrer">${PROFILE.linkedin}</a>
        </div>
        <a class="px-btn" href="${PROFILE.linkedinUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">OPEN LINK</a>
      </div>
      <div class="contact-row">
        <div>
          <div style="color:var(--p-yellow);font-family:var(--font-head);font-size:9px;">GITHUB</div>
          <a href="${PROFILE.githubUrl}" target="_blank" rel="noopener noreferrer">${PROFILE.github}</a>
        </div>
        <a class="px-btn" href="${PROFILE.githubUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">OPEN REPO</a>
      </div>
    </div>
  `;

  root.appendChild(card);
  return root;
}
