import siteConfig from './site-config.js';
import { resolveApiBase } from './api-url.js';

const $ = selector => document.querySelector(selector);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const money = value => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
const state = { token: null, products: [] };
const apiBase = resolveApiBase(siteConfig, location.origin);

async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(35000),
    });
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('A conexão demorou demais. Tente novamente.');
    throw new Error('Não foi possível conectar à API. Verifique a internet e tente novamente.');
  }
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error('O servidor retornou uma resposta inválida.');
  }
  if (!response.ok) {
    const messages = {
      401: 'E-mail ou senha incorretos, ou sessão expirada. Entre novamente.',
      403: 'Apenas administrador ou técnico pode gerenciar produtos.',
      409: 'O produto foi alterado. Atualize a lista e tente novamente.',
    };
    throw new Error(data?.message || messages[response.status] || 'Não foi possível concluir a operação.');
  }
  return data;
}

function showToast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  setTimeout(() => { $('#toast').hidden = true; }, 5000);
}

function setSignedIn(visible) {
  $('#login-form').hidden = visible;
  $('#product-manager').hidden = !visible;
  $('#logout-button').hidden = !visible;
}

async function loadProducts() {
  $('#list-error').textContent = '';
  $('#managed-products').innerHTML = '<p class="portal-empty">Carregando produtos…</p>';
  try {
    state.products = await api('/estoque');
    $('#managed-products').innerHTML = state.products.length
      ? state.products.map(product => `<article class="managed-product">
          <div><span class="product-category">${escapeHtml(product.categoria)}</span>
            <h3>${escapeHtml(product.nome)}</h3>
            <p>${money(product.preco_venda)} · Estoque: ${product.quantidade} ·
              ${product.visivel_cliente === false ? 'Oculto na loja' : 'Visível na loja'}</p>
          </div>
          <button class="button small outline" type="button" data-edit="${product.id}">Editar</button>
        </article>`).join('')
      : '<p class="portal-empty">Nenhum produto cadastrado. Use o formulário acima para adicionar o primeiro.</p>';
  } catch (error) {
    $('#managed-products').replaceChildren();
    $('#list-error').textContent = error.message;
    if (/sessão expirada|Apenas administrador/i.test(error.message)) signOut(false);
  }
}

async function signIn(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  $('#login-error').textContent = '';
  const fields = Object.fromEntries(new FormData(form));
  try {
    const session = await api('/auth/login', {
      method: 'POST',
      body: { email: fields.email.trim().toLowerCase(), password: fields.password },
    });
    if (!['ADMIN', 'TECNICO'].includes(session.role)) {
      throw new Error('Esta página é exclusiva para contas de administrador ou técnico.');
    }
    state.token = session.token;
    setSignedIn(true);
    form.reset();
    await loadProducts();
  } catch (error) {
    $('#login-error').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
}

function editProduct(id) {
  const product = state.products.find(item => item.id === id);
  if (!product) return;
  const form = $('#product-form');
  for (const field of form.elements) {
    if (field.name === 'visivel_cliente') field.checked = product.visivel_cliente !== false;
    else if (field.name && Object.hasOwn(product, field.name)) field.value = product[field.name] ?? '';
  }
  $('#product-form-title').textContent = `Editar: ${product.nome}`;
  $('#save-product').innerHTML = 'Salvar alterações <span>↗</span>';
  $('#cancel-edit').hidden = false;
  $('#product-error').textContent = '';
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetProductForm() {
  $('#product-form').reset();
  $('#product-form [name=id]').value = '';
  $('#product-form-title').textContent = 'Cadastrar produto';
  $('#save-product').innerHTML = 'Cadastrar produto <span>↗</span>';
  $('#cancel-edit').hidden = true;
  $('#product-error').textContent = '';
}

async function saveProduct(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('#save-product');
  submit.disabled = true;
  $('#product-error').textContent = '';
  const fields = Object.fromEntries(new FormData(form));
  const image = fields.imagem_url.trim();
  try {
    const name = fields.nome.trim();
    const category = fields.categoria.trim();
    const priceCost = Number(fields.preco_custo);
    const price = Number(fields.preco_venda);
    const quantity = Number(fields.quantidade);
    const minimum = Number(fields.estoque_minimo);
    if (!name || !category) throw new Error('Informe o nome e a categoria do produto.');
    if (![priceCost, price].every(value => Number.isFinite(value) && value >= 0)
        || ![quantity, minimum].every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw new Error('Confira os preços e as quantidades informadas.');
    }
    if (image && new URL(image).protocol !== 'https:') {
      throw new Error('A imagem precisa usar um endereço HTTPS.');
    }
    const product = {
      nome: name,
      categoria: category,
      descricao: fields.descricao.trim(),
      preco_custo: priceCost,
      preco_venda: price,
      quantidade: quantity,
      estoque_minimo: minimum,
      imagem_url: image || null,
      visivel_cliente: form.elements.visivel_cliente.checked,
    };
    const id = fields.id;
    await api(id ? `/estoque/${encodeURIComponent(id)}` : '/estoque', {
      method: id ? 'PUT' : 'POST',
      body: product,
    });
    resetProductForm();
    showToast(id ? 'Produto atualizado.' : 'Produto cadastrado.');
    await loadProducts();
  } catch (error) {
    $('#product-error').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
}

function signOut(clearMessage = true) {
  state.token = null;
  state.products = [];
  setSignedIn(false);
  $('#managed-products').replaceChildren();
  if (clearMessage) $('#login-error').textContent = '';
  resetProductForm();
}

$('#login-form').addEventListener('submit', signIn);
$('#product-form').addEventListener('submit', saveProduct);
$('#refresh-products').addEventListener('click', loadProducts);
$('#cancel-edit').addEventListener('click', resetProductForm);
$('#logout-button').addEventListener('click', () => signOut());
$('#managed-products').addEventListener('click', event => {
  const button = event.target.closest('[data-edit]');
  if (button) editProduct(Number(button.dataset.edit));
});
$('#year').textContent = new Date().getFullYear();
