import './contact-form-data.js';
import { initializeCatalogGuestAdmin } from './catalog-guest-admin.js';

const contactData = globalThis.PRIME_LINE_CONTACT_DATA;
const adminView = new URLSearchParams(window.location.search);
const sellerMode = adminView.get('view') === 'my-customers';
const supervisorMode = adminView.get('view') === 'as-salesperson';
const scopedCatalog = sellerMode || supervisorMode;
const sellerFromStaff = sellerMode && adminView.get('from') === 'staff';
let sellerMagicToken = sellerMode ? new URLSearchParams(window.location.hash.slice(1)).get('seller') : null;
// Credentials stay out of requests, history, and the address bar after reading.
if (sellerMode && (sellerMagicToken || sellerFromStaff)) {
  window.history.replaceState(null, '', '/admin/?view=my-customers');
}
const authDialog = document.querySelector('#authDialog');
const dashboard = document.querySelector('#dashboard');
const sellerMagicForm = document.querySelector('#sellerMagicForm');
const continueSellerMagic = document.querySelector('#continueSellerMagic');
const useSellerEmail = document.querySelector('#useSellerEmail');
const emailForm = document.querySelector('#emailForm');
const codeForm = document.querySelector('#codeForm');
const emailInput = document.querySelector('#adminEmail');
const codeInput = document.querySelector('#adminCode');
const authStatus = document.querySelector('#authStatus');
const signOutButton = document.querySelector('#signOutButton');
const adminSessionActions = document.querySelector('#adminSessionActions');
const changeEmailButton = document.querySelector('#changeEmailButton');
const contactConfig = document.querySelector('#contactConfig');
const careersRoutingConfig = document.querySelector('#careersRoutingConfig');
const adminTabs = [...document.querySelectorAll('.admin-tab')];
const adminTabPanels = adminTabs.map((tab) => document.querySelector(`#${tab.getAttribute('aria-controls')}`));
const careersRoutingStatus = document.querySelector('#careersRoutingStatus');
const careersRecipientsList = document.querySelector('#careersRecipientsList');
const newCareersRecipientEmail = document.querySelector('#newCareersRecipientEmail');
const careersPositionsInput = document.querySelector('#careersPositions');
const careersDivisionsInput = document.querySelector('#careersDivisions');
const saveCareersRoutingButton = document.querySelector('#saveCareersRouting');
const contactConfigStatus = document.querySelector('#contactConfigStatus');
const generalRecipientsList = document.querySelector('#generalRecipientsList');
const newRecipientEmail = document.querySelector('#newRecipientEmail');
const routingRulesList = document.querySelector('#routingRulesList');
const emptyRoutingRules = document.querySelector('#emptyRoutingRules');
const ruleForm = document.querySelector('#routingRuleForm');
const ruleCountry = document.querySelector('#ruleCountry');
const ruleStateSearch = document.querySelector('#ruleStateSearch');
const ruleStateOptions = document.querySelector('#ruleStateOptions');
const selectedStateChips = document.querySelector('#selectedStateChips');
const ruleStateText = document.querySelector('#ruleStateText');
const ruleRecipientsInput = document.querySelector('#ruleRecipients');
let routingConfig = null;
let careersRouting = null;
let editingRuleId = null;
let savedSnapshot = '';
let savedCareersRecipients = '';
let savedCareersPositions = '';
let savedCareersDivisions = '';
let ruleEditorDirty = false;
let selectedStateCodes = new Set();
const loadedAdminTabs = new Set();
if (scopedCatalog) {
  document.title = 'Prime Line | My Catalog Customers';
  document.querySelector('.admin-brand span').textContent = 'My Catalog Customers';
  if (sellerMode) adminSessionActions.querySelector('span').textContent = 'SALES STAFF';
  signOutButton.textContent = 'Sign Out';
  document.querySelector('.admin-tabs').hidden = true;
  document.querySelector('#guestAccessTitle').textContent = 'My Catalog Customers';
  document.querySelector('#guestAccessTitle + p').textContent = 'Manage access for the customers you invited.';
  document.querySelector('#guestAccessSharedByFilter').closest('label').hidden = true;
  document.querySelector('#guestAccessStatusFilter option[value="awaiting-response"]').hidden = true;
  document.querySelector('#deleteExpiredGuests').hidden = true;
  if (sellerMode) {
    document.querySelector('#authTitle').textContent = 'Sales Staff Sign In';
    document.querySelector('#authTitle + p').textContent = 'Enter your Prime Line company email to access your catalog customers.';
  } else {
    document.querySelector('#guestAccessTitle + p').textContent = 'Review and manage access for the selected salesperson.';
    document.querySelector('#sellerSupervisionBanner').hidden = false;
    document.querySelector('#sellerSupervisionLabel').textContent = 'Viewing as: ' + (adminView.get('seller') || 'No salesperson selected');
  }
}

const newId = () => crypto.randomUUID();

const setContactStatus = (message, isError = false) => {
  contactConfigStatus.textContent = message;
  contactConfigStatus.classList.toggle('is-error', isError);
  contactConfigStatus.classList.remove('is-dirty');
};

const configSnapshot = () => JSON.stringify({
  generalRecipients: routingConfig?.generalRecipients,
  stateRules: routingConfig?.stateRules
});

const isConfigDirty = () => Boolean(routingConfig) &&
  (configSnapshot() !== savedSnapshot || ruleEditorDirty || Boolean(newRecipientEmail.value.trim()));

const updateDirtyStatus = () => {
  if (!isConfigDirty()) return;
  contactConfigStatus.textContent = 'Unsaved changes — save before leaving this page.';
  contactConfigStatus.classList.remove('is-error');
  contactConfigStatus.classList.add('is-dirty');
};

const renderRecipients = () => {
  generalRecipientsList.replaceChildren();
  routingConfig.generalRecipients.forEach((recipient) => {
    const row = document.createElement('div');
    row.className = 'admin-recipient-row';
    const email = document.createElement('span');
    email.className = 'admin-recipient-email';
    email.textContent = recipient.email;
    const enabledLabel = document.createElement('label');
    enabledLabel.className = 'admin-toggle-label';
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = recipient.enabled;
    enabled.setAttribute('aria-label', `Enable ${recipient.email}`);
    enabled.addEventListener('change', () => {
      recipient.enabled = enabled.checked;
      updateDirtyStatus();
    });
    enabledLabel.append(enabled, document.createTextNode(' Enabled'));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'admin-text-button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => {
      routingConfig.generalRecipients = routingConfig.generalRecipients.filter((item) => item.id !== recipient.id);
      renderRecipients();
      updateDirtyStatus();
    });
    row.append(email, enabledLabel, remove);
    generalRecipientsList.append(row);
  });
};

const renderRules = () => {
  routingRulesList.replaceChildren();
  emptyRoutingRules.hidden = routingConfig.stateRules.length > 0;
  routingConfig.stateRules.forEach((rule) => {
    const row = document.createElement('tr');
    const countryName = contactData.countries.find((country) => country.code === rule.countryCode)?.name || rule.countryCode;
    const states = Array.isArray(rule.states) ? rule.states : [rule.state];
    const stateNames = rule.countryCode === 'US'
      ? states.map((code) => contactData.usStates.find((state) => state.code === code)?.name || code)
      : states;
    const stateCell = document.createElement('td');
    stateCell.dataset.label = 'States';
    stateCell.textContent = `${countryName}: ${stateNames.join(', ')}`;
    const recipientsCell = document.createElement('td');
    recipientsCell.dataset.label = 'Recipients';
    recipientsCell.textContent = rule.recipients.join(', ');
    const enabledCell = document.createElement('td');
    enabledCell.dataset.label = 'Enabled';
    const enabledLabel = document.createElement('label');
    enabledLabel.className = 'admin-toggle-label';
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = rule.enabled;
    enabled.setAttribute('aria-label', `Enable routing for ${countryName}: ${stateNames.join(', ')}`);
    enabled.addEventListener('change', () => {
      rule.enabled = enabled.checked;
      updateDirtyStatus();
    });
    enabledLabel.append(enabled, document.createTextNode(' Enabled'));
    enabledCell.append(enabledLabel);
    const actionsCell = document.createElement('td');
    actionsCell.dataset.label = 'Actions';
    const actions = document.createElement('div');
    actions.className = 'admin-rule-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'admin-text-button';
    edit.textContent = 'Edit';
    edit.addEventListener('click', () => editRule(rule));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'admin-text-button';
    remove.textContent = 'Delete';
    remove.addEventListener('click', () => {
      routingConfig.stateRules = routingConfig.stateRules.filter((item) => item.id !== rule.id);
      renderRules();
      updateDirtyStatus();
    });
    actions.append(edit, remove);
    actionsCell.append(actions);
    row.append(stateCell, recipientsCell, enabledCell, actionsCell);
    routingRulesList.append(row);
  });
};

const renderRoutingConfig = () => {
  renderRecipients();
  renderRules();
};

const loadContactConfig = async () => {
  setContactStatus('Loading saved routing configuration...');
  try {
    const response = await fetch('/api/admin/contact-routing', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Configuration is unavailable.');
    routingConfig = result;
    renderRoutingConfig();
    savedSnapshot = configSnapshot();
    ruleEditorDirty = false;
    setContactStatus(result.updatedAt ? `Last saved: ${new Date(result.updatedAt).toLocaleString()}` : 'Using the initial default recipient. Save to confirm configuration.');
  } catch (error) {
    routingConfig = null;
    setContactStatus(error.message || 'Configuration could not be loaded.', true);
  }
};

const setCareersRoutingStatus = (message, isError = false, isDirty = false) => {
  careersRoutingStatus.textContent = message;
  careersRoutingStatus.classList.toggle('is-error', isError);
  careersRoutingStatus.classList.toggle('is-dirty', isDirty);
};

const renderCareersRecipients = () => {
  careersRecipientsList.replaceChildren();
  careersRouting.generalRecipients.forEach((recipient) => {
    const row = document.createElement('div');
    row.className = 'admin-recipient-row';
    const email = document.createElement('span');
    email.className = 'admin-recipient-email';
    email.textContent = recipient.email;
    const enabledLabel = document.createElement('label');
    enabledLabel.className = 'admin-toggle-label';
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = recipient.enabled;
    enabled.setAttribute('aria-label', `Enable ${recipient.email} for Join Our Team`);
    enabled.addEventListener('change', () => {
      recipient.enabled = enabled.checked;
      updateCareersRoutingDirtyStatus();
    });
    enabledLabel.append(enabled, document.createTextNode(' Enabled'));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'admin-text-button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => {
      careersRouting.generalRecipients = careersRouting.generalRecipients.filter((item) => item.id !== recipient.id);
      renderCareersRecipients();
      updateCareersRoutingDirtyStatus();
    });
    row.append(email, enabledLabel, remove);
    careersRecipientsList.append(row);
  });
};

const updateCareersRoutingDirtyStatus = () => {
  if (!careersRouting) return;
  const changed = JSON.stringify(careersRouting.generalRecipients) !== savedCareersRecipients
    || careersPositionsInput.value !== savedCareersPositions
    || careersDivisionsInput.value !== savedCareersDivisions
    || Boolean(newCareersRecipientEmail.value.trim());
  if (changed) setCareersRoutingStatus('Unsaved changes — save before leaving this page.', false, true);
  else setCareersRoutingStatus('All changes are saved.');
};

const loadCareersRouting = async () => {
  setCareersRoutingStatus('Loading Join Our Team recipients...');
  try {
    const response = await fetch('/api/admin/contact-routing?form=careers', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Join Our Team recipients are unavailable.');
    careersRouting = result;
    renderCareersRecipients();
    savedCareersRecipients = JSON.stringify(result.generalRecipients);
    careersPositionsInput.value = result.positions.join('\n');
    careersDivisionsInput.value = result.divisions.join('\n');
    savedCareersPositions = careersPositionsInput.value;
    savedCareersDivisions = careersDivisionsInput.value;
    setCareersRoutingStatus(result.updatedAt
      ? `Last saved: ${new Date(result.updatedAt).toLocaleString()}`
      : 'Using the initial default recipient. Save to confirm configuration.');
  } catch (error) {
    careersRouting = null;
    setCareersRoutingStatus(error.message || 'Join Our Team recipients could not be loaded.', true);
  }
};

const activateAdminTab = async (tabId) => {
  const selectedTab = adminTabs.find((tab) => tab.id === tabId);
  if (!selectedTab) return;
  adminTabs.forEach((tab, index) => {
    const active = tab === selectedTab;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    adminTabPanels[index].hidden = !active;
  });
  if (loadedAdminTabs.has(tabId)) return;
  loadedAdminTabs.add(tabId);
  if (tabId === 'contactTab') await loadContactConfig();
  if (tabId === 'careersTab') await loadCareersRouting();
  if (tabId === 'catalogTab') await initializeCatalogGuestAdmin();
};

adminTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateAdminTab(tab.id));
  tab.addEventListener('keydown', (event) => {
    let nextIndex;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % adminTabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + adminTabs.length) % adminTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = adminTabs.length - 1;
    else return;
    event.preventDefault();
    adminTabs[nextIndex].focus();
    activateAdminTab(adminTabs[nextIndex].id);
  });
});

document.querySelector('#addCareersRecipientForm').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!careersRouting) return;
  const email = newCareersRecipientEmail.value.trim();
  if (careersRouting.generalRecipients.some((recipient) => recipient.email.toLowerCase() === email.toLowerCase())) {
    setCareersRoutingStatus('That recipient is already in the Join Our Team list.', true);
    return;
  }
  careersRouting.generalRecipients.push({ id: newId(), email, enabled: true });
  newCareersRecipientEmail.value = '';
  renderCareersRecipients();
  updateCareersRoutingDirtyStatus();
});

careersPositionsInput.addEventListener('input', updateCareersRoutingDirtyStatus);
careersDivisionsInput.addEventListener('input', updateCareersRoutingDirtyStatus);
newCareersRecipientEmail.addEventListener('input', updateCareersRoutingDirtyStatus);
document.querySelector('#reloadCareersRouting').addEventListener('click', () => {
  const hasChanges = careersRouting
    && (
      JSON.stringify(careersRouting.generalRecipients) !== savedCareersRecipients
      || careersPositionsInput.value !== savedCareersPositions
      || careersDivisionsInput.value !== savedCareersDivisions
      || newCareersRecipientEmail.value.trim()
    );
  if (hasChanges && !window.confirm('Discard unsaved Join Our Team recipient changes and reload?')) return;
  newCareersRecipientEmail.value = '';
  loadCareersRouting();
});

saveCareersRoutingButton.addEventListener('click', async () => {
  if (!careersRouting || saveCareersRoutingButton.disabled) return;
  const positions = careersPositionsInput.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  const divisions = careersDivisionsInput.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  if (!positions.length || !divisions.length) {
    setCareersRoutingStatus('Keep at least one position and one division or location.', true);
    return;
  }
  if (!careersRouting.generalRecipients.some((recipient) => recipient.enabled)) {
    setCareersRoutingStatus('At least one Join Our Team recipient must remain enabled.', true);
    return;
  }
  saveCareersRoutingButton.disabled = true;
  setCareersRoutingStatus('Saving Join Our Team recipients...');
  try {
    const response = await fetch('/api/admin/contact-routing?form=careers', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        generalRecipients: careersRouting.generalRecipients,
        stateRules: [],
        positions,
        divisions
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Join Our Team recipients could not be saved.');
    careersRouting = result;
    savedCareersRecipients = JSON.stringify(result.generalRecipients);
    careersPositionsInput.value = result.positions.join('\n');
    careersDivisionsInput.value = result.divisions.join('\n');
    savedCareersPositions = careersPositionsInput.value;
    savedCareersDivisions = careersDivisionsInput.value;
    renderCareersRecipients();
    setCareersRoutingStatus(`Saved: ${new Date(result.updatedAt).toLocaleString()}`);
  } catch (error) {
    setCareersRoutingStatus(error.message || 'Join Our Team recipients could not be saved.', true);
  } finally {
    saveCareersRoutingButton.disabled = false;
  }
});

const selectedUsStates = () =>
  contactData.usStates.filter((state) => selectedStateCodes.has(state.code)).map((state) => state.code);

const renderSelectedStateChips = () => {
  selectedStateChips.replaceChildren();
  contactData.usStates.filter((state) => selectedStateCodes.has(state.code)).forEach((state) => {
    const chip = document.createElement('span');
    chip.className = 'admin-state-chip';
    chip.textContent = state.code;
    selectedStateChips.append(chip);
  });
};

const renderStateOptions = () => {
  const query = ruleStateSearch.value.trim().toLocaleLowerCase('en-US');
  ruleStateOptions.replaceChildren();
  contactData.usStates
    .filter((state) => `${state.name} ${state.code}`.toLocaleLowerCase('en-US').includes(query))
    .forEach((state) => {
      const label = document.createElement('label');
      label.className = 'admin-state-option';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = state.code;
      checkbox.checked = selectedStateCodes.has(state.code);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selectedStateCodes.add(state.code);
        else selectedStateCodes.delete(state.code);
        renderSelectedStateChips();
        ruleEditorDirty = true;
        updateDirtyStatus();
      });
      label.append(checkbox, document.createTextNode(`${state.name} (${state.code})`));
      ruleStateOptions.append(label);
    });
  renderSelectedStateChips();
};

const updateRuleStateField = (clear = false) => {
  const isUnitedStates = ruleCountry.value === 'US';
  if (clear) {
    selectedStateCodes.clear();
    ruleStateSearch.value = '';
    ruleStateText.value = '';
  }
  document.querySelector('#ruleStatesField').hidden = !isUnitedStates;
  ruleStateSearch.disabled = !isUnitedStates;
  document.querySelector('#ruleStateTextLabel').hidden = isUnitedStates;
  ruleStateText.disabled = isUnitedStates;
  ruleStateText.required = !isUnitedStates;
  renderStateOptions();
};

const editRule = (rule) => {
  editingRuleId = rule.id;
  ruleCountry.value = rule.countryCode;
  updateRuleStateField(true);
  if (rule.countryCode === 'US') {
    selectedStateCodes = new Set(Array.isArray(rule.states) ? rule.states : [rule.state]);
    renderStateOptions();
    renderSelectedStateChips();
  } else {
    ruleStateText.value = (Array.isArray(rule.states) ? rule.states[0] : rule.state) || '';
  }
  ruleRecipientsInput.value = rule.recipients.join('\n');
  document.querySelector('#routingRuleFormTitle').textContent = 'Edit routing rule';
  document.querySelector('#saveRuleButton').textContent = 'Update rule';
  document.querySelector('#cancelRuleEdit').hidden = false;
  ruleForm.hidden = false;
  ruleEditorDirty = false;
  ruleForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
};

const showStatus = (message, isError = false) => {
  authStatus.textContent = message;
  authStatus.classList.toggle('is-error', isError);
};

const showSignedOut = () => {
  dashboard.hidden = true;
  adminSessionActions.hidden = true;
  if (!authDialog.open) authDialog.showModal();
  sellerMagicForm.hidden = true;
  emailForm.hidden = false;
  codeForm.hidden = true;
  codeInput.value = '';
};

const loadSession = async (expectedSellerHash = null) => {
  const response = await fetch(sellerMode ? '/api/admin/session?scope=mine' : '/api/admin/session', {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store'
  });
  if (sellerMode && response.status === 401) return false;
  if (!response.ok) throw new Error('session-unavailable');
  const result = await response.json();
  if (result.authenticated !== true || (sellerMode && result.resource !== 'catalog-seller')) return false;
  if (expectedSellerHash) {
    if (typeof result.email !== 'string') return false;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(result.email.trim().toLowerCase()));
    const actual = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    if (actual !== expectedSellerHash) return false;
  }
  dashboard.hidden = false;
  if (sellerMode && result.email) adminSessionActions.querySelector('span').textContent = result.email;
  adminSessionActions.hidden = false;
  loadedAdminTabs.clear();
  if (authDialog.open) authDialog.close();
  await activateAdminTab(scopedCatalog || adminView.get('view') === 'catalog' ? 'catalogTab' : 'contactTab');
  return true;
};

authDialog.addEventListener('cancel', (event) => event.preventDefault());

contactData.countries.forEach((country) => ruleCountry.add(new Option(country.name, country.code)));
ruleCountry.value = 'US';
ruleCountry.selectedOptions[0].defaultSelected = true;
renderStateOptions();
ruleCountry.addEventListener('change', () => updateRuleStateField(true));
ruleStateSearch.addEventListener('input', renderStateOptions);
document.querySelector('#selectAllStates').addEventListener('click', () => {
  selectedStateCodes = new Set(contactData.usStates.map((state) => state.code));
  renderStateOptions();
  ruleEditorDirty = true;
  updateDirtyStatus();
});
document.querySelector('#clearStates').addEventListener('click', () => {
  selectedStateCodes.clear();
  renderStateOptions();
  ruleEditorDirty = true;
  updateDirtyStatus();
});
ruleForm.addEventListener('input', (event) => {
  if (event.target !== ruleStateSearch) {
    ruleEditorDirty = true;
    updateDirtyStatus();
  }
});
ruleCountry.addEventListener('change', () => {
  ruleEditorDirty = true;
  updateDirtyStatus();
});
updateRuleStateField();

document.querySelector('#addRecipientForm').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!routingConfig) return;
  const email = newRecipientEmail.value.trim();
  if (routingConfig.generalRecipients.some((recipient) => recipient.email.toLowerCase() === email.toLowerCase())) {
    setContactStatus('That recipient is already in the list.', true);
    return;
  }
  routingConfig.generalRecipients.push({ id: newId(), email, enabled: true });
  newRecipientEmail.value = '';
  renderRecipients();
  updateDirtyStatus();
  setContactStatus('Recipient added. Save changes to apply it.');
});

newRecipientEmail.addEventListener('input', updateDirtyStatus);

ruleForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!routingConfig) return;
  const isUnitedStates = ruleCountry.value === 'US';
  const states = isUnitedStates ? selectedUsStates() : [ruleStateText.value.trim()];
  if (!ruleForm.reportValidity()) return;
  if (!states.filter(Boolean).length) {
    setContactStatus(isUnitedStates ? 'Select at least one state.' : 'Enter a state or province.', true);
    return;
  }
  const countryCode = ruleCountry.value;
  const recipients = ruleRecipientsInput.value.split(/[\n,;]+/).map((email) => email.trim()).filter(Boolean);
  const existing = routingConfig.stateRules.find((rule) => rule.id === editingRuleId);
  const rule = {
    id: editingRuleId || newId(),
    countryCode,
    states,
    recipients,
    enabled: existing ? existing.enabled : true
  };
  if (existing) {
    routingConfig.stateRules = routingConfig.stateRules.map((item) => item.id === editingRuleId ? rule : item);
  } else {
    routingConfig.stateRules.push(rule);
  }
  resetRuleEditor();
  renderRules();
  updateDirtyStatus();
  setContactStatus('Rule updated. Save changes to apply it.');
});

const resetRuleEditor = () => {
  ruleForm.reset();
  editingRuleId = null;
  ruleEditorDirty = false;
  ruleForm.hidden = true;
  document.querySelector('#addRoutingRule').hidden = false;
  updateRuleStateField();
  document.querySelector('#routingRuleFormTitle').textContent = 'Add a routing rule';
  document.querySelector('#saveRuleButton').textContent = 'Add rule';
  document.querySelector('#cancelRuleEdit').hidden = true;
  updateDirtyStatus();
};

document.querySelector('#addRoutingRule').addEventListener('click', () => {
  ruleForm.hidden = false;
  document.querySelector('#addRoutingRule').hidden = true;
  ruleCountry.value = 'US';
  updateRuleStateField(true);
  ruleForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

document.querySelector('#cancelRuleEdit').addEventListener('click', resetRuleEditor);

document.querySelector('#reloadContactConfig').addEventListener('click', () => {
  if (isConfigDirty() && !window.confirm('Discard unsaved changes and reload the saved configuration?')) return;
  resetRuleEditor();
  loadContactConfig();
});

window.addEventListener('beforeunload', (event) => {
  const careersDirty = careersRouting && (
    JSON.stringify(careersRouting.generalRecipients) !== savedCareersRecipients
    || careersPositionsInput.value !== savedCareersPositions
    || careersDivisionsInput.value !== savedCareersDivisions
    || Boolean(newCareersRecipientEmail.value.trim())
  );
  if (!isConfigDirty() && !careersDirty) return;
  event.preventDefault();
  event.returnValue = '';
});

document.querySelector('#saveContactConfig').addEventListener('click', async (event) => {
  if (!routingConfig || event.currentTarget.disabled) return;
  if (ruleEditorDirty || newRecipientEmail.value.trim()) {
    setContactStatus('Finish or cancel the current edit before saving configuration.', true);
    return;
  }
  if (!routingConfig.generalRecipients.some((recipient) => recipient.enabled)) {
    setContactStatus('At least one general recipient must remain enabled.', true);
    return;
  }
  const button = event.currentTarget;
  button.disabled = true;
  setContactStatus('Saving configuration...');
  try {
    const response = await fetch('/api/admin/contact-routing', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        generalRecipients: routingConfig.generalRecipients,
        stateRules: routingConfig.stateRules
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Configuration could not be saved.');
    routingConfig = result;
    savedSnapshot = configSnapshot();
    renderRoutingConfig();
    setContactStatus(`Saved: ${new Date(result.updatedAt).toLocaleString()}`);
  } catch (error) {
    setContactStatus(error.message || 'Configuration could not be saved.', true);
  } finally {
    button.disabled = false;
  }
});

emailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!emailForm.reportValidity()) return;

  const button = emailForm.querySelector('button[type="submit"]');
  button.disabled = true;
  showStatus('Checking access and sending a code if authorized...');
  try {
    const response = await fetch(sellerMode ? '/api/admin/request-code?scope=mine' : '/api/admin/request-code', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailInput.value.trim() })
    });
    if (!response.ok) throw new Error('request-failed');
    emailForm.hidden = true;
    codeForm.hidden = false;
    showStatus('If this address is authorized, a code has been sent. Enter it below.');
    codeInput.focus();
  } catch {
    showStatus('We could not process the request. Please try again.', true);
  } finally {
    button.disabled = false;
  }
});

codeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!codeForm.reportValidity()) return;

  const button = codeForm.querySelector('button[type="submit"]');
  button.disabled = true;
  showStatus('Verifying your code...');
  try {
    const response = await fetch(sellerMode ? '/api/admin/verify-code?scope=mine' : '/api/admin/verify-code', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: codeInput.value.trim() })
    });
    if (!response.ok) throw new Error('verification-failed');
    codeInput.value = '';
    if (!(await loadSession())) throw new Error('session-not-created');
    showStatus('');
  } catch {
    showStatus('The code is invalid or expired, or sign-in is temporarily unavailable.', true);
    codeInput.select();
  } finally {
    button.disabled = false;
  }
});

codeInput.addEventListener('input', () => {
  codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
});

changeEmailButton.addEventListener('click', () => {
  emailForm.hidden = false;
  codeForm.hidden = true;
  codeInput.value = '';
  showStatus('');
  emailInput.focus();
});

signOutButton.addEventListener('click', async () => {
  const careersDirty = careersRouting && (
    JSON.stringify(careersRouting.generalRecipients) !== savedCareersRecipients
    || careersPositionsInput.value !== savedCareersPositions
    || careersDivisionsInput.value !== savedCareersDivisions
    || Boolean(newCareersRecipientEmail.value.trim())
  );
  if ((isConfigDirty() || careersDirty) && !window.confirm('You have unsaved changes. Sign out and discard them?')) return;
  signOutButton.disabled = true;
  try {
    const response = await fetch(sellerMode ? '/api/admin/logout?scope=mine' : '/api/admin/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    if (!response.ok) throw new Error('logout-failed');
    if (sellerMode) { window.location.reload(); return; }
    showSignedOut();
    showStatus('You have signed out.');
  } catch {
    showStatus('Sign out could not be completed. Please try again.', true);
  } finally {
    signOutButton.disabled = false;
  }
});

const openSellerBridge = async payload => {
  const response = await fetch('/api/admin/verify-code?scope=mine', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (!response.ok) return false;
  return await loadSession();
};

continueSellerMagic.addEventListener('click', async () => {
  if (!sellerMode || !sellerMagicToken) return;
  continueSellerMagic.disabled = true;
  const token = sellerMagicToken;
  sellerMagicToken = null;
  try {
    if (await openSellerBridge({ sellerToken: token })) { showStatus(''); return; }
    showSignedOut();
    showStatus('This sign-in link has expired or already been used. You can sign in with your company email.', true);
  } catch {
    showSignedOut();
    showStatus('Sign-in could not be confirmed. Please sign in with your company email.', true);
  } finally { continueSellerMagic.disabled = false; }
});
useSellerEmail.addEventListener('click', () => {
  sellerMagicToken = null;
  showSignedOut();
  showStatus('');
  emailInput.focus();
});

const initializeAdminSession = async () => {
  if (sellerMagicToken) {
    const expectedSellerHash = sellerMagicToken.split('.')[0];
    if (/^[a-f0-9]{64}$/.test(expectedSellerHash)) {
      try {
        if (await loadSession(expectedSellerHash)) { sellerMagicToken = null; return; }
      } catch { /* Offer personal link confirmation instead. */ }
    }
    // A GET or email scanner cannot consume the link. A deliberate continue
    // action redeems it in a same-origin POST, without any verification code.
    showSignedOut();
    emailForm.hidden = true;
    sellerMagicForm.hidden = false;
    showStatus('Your personal sign-in link is ready. Continue to your customers.');
    continueSellerMagic.focus();
    return;
  }
  if (sellerFromStaff) {
    if (await openSellerBridge({ staffSession: true })) return;
    showSignedOut();
    showStatus('Your staff session is no longer available. Sign in with your company email.');
    return;
  }
  if (!await loadSession()) showSignedOut();
};

initializeAdminSession().catch(() => {
  showSignedOut();
  showStatus('Session status is temporarily unavailable. Try again shortly.', true);
});
