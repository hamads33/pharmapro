import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { freshnessLabel } from '../format';

import { Icon } from '../Icon';
import type { IconName } from '../Icon';
import type { OwnerApi, OwnerMe, Page, ProductStock } from '../api';
import { sortedSuppliers } from '../business';
import type { Supplier } from '../business';
import { C, F } from '../theme';
import { Badge, Button, Card, ErrorBox, FadeIn, Loading, Pill, Segmented, T } from '../ui';
import { useLoad } from '../useLoad';
import {
  dateLabel,
  demandHtml,
  demandProblem,
  emptyLine,
  lineProblem,
  matching,
  newDemand,
  restockQuantity,
  readHistory,
  saveDemand,
  storageScope,
} from './demandData';
import type { Demand, DemandLine, Paper, StorageAdapter } from './demandData';

const web = Platform.OS === 'web';
const storage: StorageAdapter = web
  ? {
      get: async (k) => window.sessionStorage.getItem(k),
      put: async (k, v) => window.sessionStorage.setItem(k, v),
      remove: async (k) => window.sessionStorage.removeItem(k),
    }
  : {
      get: SecureStore.getItemAsync,
      put: (k, v) =>
        SecureStore.setItemAsync(k, v, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
      remove: SecureStore.deleteItemAsync,
    };

async function output(record: Demand, paper: Paper, pdf: boolean) {
  const html = demandHtml(record, pdf ? 'A4' : paper);
  if (web) {
    const popup = window.open('', '_blank');
    if (!popup) throw Error('Allow pop-ups to print or save a PDF.');
    popup.opener = null;
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    popup.onafterprint = () => popup.close();
    popup.focus();
    popup.print();
    return;
  }
  const Print = await import('expo-print');
  if (!pdf)
    return Print.printAsync({
      html,
      width: paper === '58' ? 164 : paper === '80' ? 227 : 595,
      height: 842,
    });
  const Sharing = await import('expo-sharing');
  if (!(await Sharing.isAvailableAsync()))
    throw Error('Sharing is unavailable. Choose Print and use Save as PDF.');
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
  await Sharing.shareAsync(uri, {
    mimeType: 'application/pdf',
    UTI: 'com.adobe.pdf',
    dialogTitle: 'Share supplier demand',
  });
}

function Action({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.row, { minHeight: 44, opacity: pressed ? 0.55 : 1 }]}
    >
      <Icon name={icon} size={18} />
      <T style={{ flexShrink: 1 }} w="semibold">
        {label}
      </T>
    </Pressable>
  );
}
function Field({
  label,
  value,
  onChange,
  hint,
  numeric,
  limit = 200,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint: string;
  numeric?: boolean;
  limit?: number;
}) {
  return (
    <View style={{ gap: 5 }}>
      <T size={13} color={C.muted} w="medium">
        {label}
      </T>
      <TextInput
        accessibilityLabel={label}
        maxLength={limit}
        value={value}
        onChangeText={onChange}
        keyboardType={numeric ? 'number-pad' : 'default'}
        placeholder={hint}
        placeholderTextColor={C.subtle}
        style={s.field}
      />
    </View>
  );
}
function DraftLines({ d, edit }: { d: Demand; edit?: (i: number) => void }) {
  return (
    <Card style={{ gap: 9 }}>
      <T size={19} w="semibold">
        Items · {d.lines.length}
      </T>
      {!d.lines.length && (
        <T color={C.subtle}>Add medicines or supplies in the pack sizes you need.</T>
      )}
      {d.lines.map((l, i) => (
        <Pressable
          key={i}
          disabled={!edit}
          accessibilityRole={edit ? 'button' : undefined}
          onPress={() => edit?.(i)}
          style={[s.row, s.divider]}
        >
          <View style={s.flex}>
            <T w="medium" size={16}>
              {l.name}
            </T>
            <T color={C.subtle}>{l.unit || 'Piece'}</T>
          </View>
          <T w="bold" size={17}>
            {l.quantity}
          </T>
          {edit && <Icon name="edit-2" color={C.subtle} size={16} />}
        </Pressable>
      ))}
    </Card>
  );
}

function Reorder({ api, pick }: { api: OwnerApi; pick: (p: ProductStock) => void }) {
  const [filter, choose] = useState('low');
  const [page, go] = useState(1);
  const data = useLoad(
    () => api.read<Page<ProductStock>>('inventory/products', { filter, page, pageSize: 10 }),
    [api, filter, page],
  );
  const state = data.data && freshnessLabel(data.data.freshness);
  return (
    <>
      <View style={s.wrap}>
        {[
          ['low', 'Low'],
          ['out', 'Out of stock'],
          ['expired_only', 'Expired only'],
        ].map(([key, label]) => (
          <Pill
            key={key}
            label={label!}
            active={filter === key}
            onPress={() => {
              choose(key!);
              go(1);
            }}
          />
        ))}
      </View>
      {data.error ? (
        <ErrorBox message={data.error} onRetry={data.reload} />
      ) : data.busy || !data.data ? (
        <Loading />
      ) : (
        <>
          {state && <Badge tone={state.tone}>{state.text}</Badge>}
          <T color={C.subtle} size={13}>
            Review each quantity before adding it. Suggestions bring sellable stock just above its
            reorder level.
          </T>
          {!data.data.items.length && <T>No matching stock.</T>}
          {data.data.items.map((p) => (
            <Pressable
              accessibilityRole="button"
              key={p.productId}
              style={[s.divider, s.row]}
              onPress={() => pick(p)}
            >
              <View style={[s.flex, { gap: 4 }]}>
                <T w="semibold" size={16}>
                  {p.productName}
                </T>
                <T size={13} color={C.subtle}>
                  {p.sellableBase} {p.baseUnitPlural} sellable · {p.onHandBase} on hand
                </T>
                <T w="medium">
                  {restockQuantity(p)
                    ? 'Review ' + restockQuantity(p) + ' ' + p.baseUnitPlural
                    : 'Set quantity'}
                </T>
              </View>
              <Icon name="chevron-right" size={18} />
            </Pressable>
          ))}
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            {page > 1 && (
              <Action label="Previous" icon="chevron-left" onPress={() => go(page - 1)} />
            )}
            {page * 10 < data.data.total && (
              <Action label="Next" icon="chevron-right" onPress={() => go(page + 1)} />
            )}
          </View>
        </>
      )}
    </>
  );
}
function ItemEditor({
  api,
  initial,
  apply,
  remove,
  cancel,
}: {
  api: OwnerApi;
  initial: DemandLine;
  apply: (l: DemandLine) => void;
  remove?: () => void;
  cancel: () => void;
}) {
  const [mode, choose] = useState('type');
  const [stock, review] = useState<ProductStock | null>(null);
  const [l, set] = useState(initial);
  const [term, search] = useState('');
  const [picked, pick] = useState('');
  const [q, query] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => query(term.trim()), 300);
    return () => clearTimeout(timer);
  }, [term]);
  const products = useLoad(
    async () =>
      q
        ? api.read<Page<ProductStock>>('inventory/products', {
            q,
            filter: 'all',
            pageSize: 12,
            page: 1,
          })
        : null,
    [api, q],
  );
  const detail = useLoad(
    async () =>
      picked
        ? api.read<{ units: { label: string; baseUnitsPerUnit: number; isActive: boolean }[] }>(
            'inventory/products/' + encodeURIComponent(picked),
          )
        : null,
    [api, picked],
  );
  const problem = lineProblem(l);
  return (
    <>
      <View style={s.row}>
        <T size={25} w="semibold" style={s.flex}>
          {remove ? 'Edit item' : 'Add item'}
        </T>
        <Action label="Cancel" icon="x" onPress={cancel} />
      </View>
      <Card style={s.stack}>
        {!remove && (
          <Segmented
            value={mode}
            options={[
              ['type', 'Type or search'],
              ['restock', 'Restock'],
            ]}
            onChange={choose}
          />
        )}
        {mode === 'restock' ? (
          <Reorder
            api={api}
            pick={(p) => {
              review(p);
              search('');
              pick(p.productId);
              choose('type');
              set({ name: p.productName, unit: p.baseUnitPlural, quantity: restockQuantity(p) });
            }}
          />
        ) : (
          <>
            {stock && (
              <View style={s.stack}>
                <Badge tone="warn">
                  {stock.status === 'low'
                    ? 'Low stock'
                    : stock.status === 'out'
                      ? 'Out of stock'
                      : 'Expired only'}
                </Badge>
                <T>
                  {stock.sellableBase} {stock.baseUnitPlural} sellable · {stock.onHandBase} on hand
                </T>
                <T color={C.subtle}>
                  {stock.lowStockThresholdBase == null
                    ? 'No threshold set. Enter the required quantity.'
                    : 'Reorder level ' +
                      stock.lowStockThresholdBase +
                      ' ' +
                      stock.baseUnitPlural +
                      '. Check quantity and pack before adding.'}
                </T>
              </View>
            )}
            <Field
              label="Item name"
              hint="Type any item or search stock"
              limit={480}
              value={l.name}
              onChange={(name) => {
                set({ ...l, name });
                review(null);
                search(name);
                pick('');
              }}
            />
            {term.trim() !== '' &&
              (products.busy || q !== term.trim() ? (
                <ActivityIndicator />
              ) : products.error ? (
                <T color={C.subtle}>Catalog unavailable. You can still type an item.</T>
              ) : (
                <>
                  {products.data?.items
                    .filter((p) => p.status !== 'disabled')
                    .slice(0, 5)
                    .map((p) => (
                      <Pressable
                        accessibilityRole="button"
                        key={p.productId}
                        style={s.divider}
                        onPress={() => {
                          set({ ...l, name: p.productName, unit: p.baseUnitPlural });
                          pick(p.productId);
                          search('');
                        }}
                      >
                        <T w="medium">{p.productName}</T>
                        <T size={12} color={C.subtle}>
                          {p.sellableBase} {p.baseUnitPlural} sellable
                        </T>
                      </Pressable>
                    ))}
                  <Action label="Use my typed name" icon="edit-3" onPress={() => search('')} />
                </>
              ))}
            {picked &&
              (detail.busy ? (
                <ActivityIndicator />
              ) : detail.error ? (
                <T color={C.subtle}>Pack options unavailable. Enter a unit below.</T>
              ) : (
                <View style={s.wrap}>
                  {detail.data?.units
                    .filter((u) => u.isActive)
                    .map((u, i) => {
                      const label =
                        u.label + (u.baseUnitsPerUnit > 1 ? ' × ' + u.baseUnitsPerUnit : '');
                      return (
                        <Pill
                          key={i}
                          label={label}
                          active={l.unit === label}
                          onPress={() =>
                            set({
                              ...l,
                              unit: label,
                              quantity: stock
                                ? restockQuantity(stock, u.baseUnitsPerUnit)
                                : l.quantity,
                            })
                          }
                        />
                      );
                    })}
                </View>
              ))}
            <View style={s.row}>
              <View style={s.flex}>
                <Field
                  label="Pack or unit"
                  hint="Piece"
                  value={l.unit}
                  limit={96}
                  onChange={(unit) => {
                    set({ ...l, unit, quantity: stock ? '' : l.quantity });
                    review(null);
                  }}
                />
              </View>
              <View style={{ width: 98 }}>
                <Field
                  label="Quantity"
                  hint="1"
                  value={l.quantity}
                  numeric
                  limit={6}
                  onChange={(quantity) => set({ ...l, quantity })}
                />
              </View>
            </View>
            {problem ? (
              <T color={C.subtle}>{problem}</T>
            ) : (
              <Button
                label={remove ? 'Update item' : 'Add to demand'}
                onPress={() =>
                  apply({
                    name: l.name.trim(),
                    unit: l.unit.trim() || 'Piece',
                    quantity: String(Number(l.quantity)),
                  })
                }
              />
            )}
            {remove && <Button kind="ghost" label="Remove item" onPress={remove} />}
          </>
        )}
      </Card>
    </>
  );
}

export function Demands({ api, me }: { api: OwnerApi; me: OwnerMe }) {
  const scope = storageScope(api.baseUrl, me.account.id);
  const history = useLoad(() => readHistory(storage, scope), [scope]);
  const suppliers = useLoad(() => api.read<{ items: Supplier[] }>('suppliers'), [api]);
  const [filter, choose] = useState('');
  const [q, search] = useState('');
  const [limit, show] = useState(20);
  const [selected, select] = useState<Demand | null>(null);
  const [draft, set] = useState<Demand | null>(null);
  const [suggest, hints] = useState(false);
  const [index, focus] = useState<number | null>(null);
  const [paper, width] = useState<Paper>('A4');
  const [busy, lock] = useState('');
  const [error, warn] = useState('');
  const [discard, ask] = useState(false);
  const running = useRef(false);
  const list = history.data ?? [];
  const found = matching(list, filter, q);
  const names = [...new Set(list.map((d) => d.supplier))].sort();
  const back = () => {
    if (running.current) return;
    warn('');
    if (index !== null) focus(null);
    else if (draft) ask(true);
    else select(null);
  };
  function start(d: Demand) {
    set(d);
    ask(false);
    hints(!d.supplier);
    warn('');
  }
  async function run(label: string, task: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    lock(label);
    warn('');
    try {
      await task();
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Could not complete this action. Try again.');
    } finally {
      running.current = false;
      lock('');
    }
  }
  async function save(d: Demand) {
    await run('Saving demand', async () => {
      const saved = await saveDemand(storage, scope, d);
      set(null);
      select(saved[0]!);
      choose(saved[0]!.supplier);
      search('');
      show(20);
      await history.reload();
    });
  }
  return (
    <>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <T size={29} w="semibold">
          Supplier demands
        </T>
        <T color={C.subtle}>
          {web ? 'Saved in this browser tab only.' : 'Saved securely on this phone.'} Separate from
          desktop orders and stock.
        </T>
        {history.error ? (
          <ErrorBox message={history.error} onRetry={history.reload} />
        ) : history.busy ? (
          <Loading />
        ) : (
          <>
            <Button
              label="+  New demand"
              onPress={() => start({ ...newDemand(), supplier: filter })}
            />
            {list.length > 0 ? (
              <>
                <Field
                  label="Search history"
                  value={q}
                  hint="Supplier, item or notes"
                  onChange={(v) => {
                    search(v);
                    show(20);
                  }}
                />
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={s.row}
                >
                  {['', ...names].map((n) => (
                    <Pill
                      key={n}
                      label={n || 'All suppliers'}
                      active={n === filter}
                      onPress={() => {
                        choose(n);
                        show(20);
                      }}
                    />
                  ))}
                </ScrollView>
                <T color={C.subtle}>{found.length} matching · Recently updated</T>
                {found.slice(0, limit).map((d) => (
                  <Pressable
                    key={d.id}
                    accessibilityRole="button"
                    onPress={() => {
                      select(d);
                      warn('');
                    }}
                  >
                    <Card style={s.stack}>
                      <View style={s.row}>
                        <T style={s.flex} size={18} w="semibold">
                          {d.supplier}
                        </T>
                        <Icon name="chevron-right" />
                      </View>
                      <T lines={2}>
                        {d.lines[0]?.name}
                        {d.lines.length > 1 ? ' + ' + (d.lines.length - 1) + ' more' : ''}
                      </T>
                      <T size={13} color={C.subtle}>
                        {dateLabel(d)} · v{d.version}
                      </T>
                    </Card>
                  </Pressable>
                ))}
                {found.length > limit && (
                  <Button label="Earlier demands" kind="ghost" onPress={() => show(limit + 20)} />
                )}
              </>
            ) : (
              <FadeIn>
                <Card style={s.stack}>
                  <Icon name="inbox" size={28} />
                  <T w="semibold" size={18}>
                    No saved demands yet
                  </T>
                  <T color={C.muted}>
                    Search stock or type a custom item, then save a copy to print or share with your
                    supplier.
                  </T>
                </Card>
              </FadeIn>
            )}
          </>
        )}
      </ScrollView>
      <Modal visible={!!draft || !!selected} onRequestClose={back} animationType="slide">
        <SafeAreaView style={{ flex: 1, backgroundColor: C.canvas }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={s.flex}
          >
            <ScrollView
              key={index !== null ? 'line' : draft ? 'draft' : 'detail'}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={s.page}
            >
              {busy ? (
                <View style={s.stack}>
                  <Loading />
                  <T style={{ textAlign: 'center' }}>{busy}…</T>
                </View>
              ) : (
                <>
                  {!!error && <T color={C.bad}>{error}</T>}
                  {draft ? (
                    discard ? (
                      <Card style={s.stack}>
                        <T size={21} w="semibold">
                          Discard unsaved changes?
                        </T>
                        <Button label="Keep editing" onPress={() => ask(false)} />
                        <Button
                          label="Discard changes"
                          kind="ghost"
                          onPress={() => {
                            ask(false);
                            set(null);
                          }}
                        />
                      </Card>
                    ) : index !== null ? (
                      <ItemEditor
                        api={api}
                        initial={draft.lines[index] ?? emptyLine()}
                        cancel={back}
                        remove={
                          draft.lines[index]
                            ? () => {
                                set({ ...draft, lines: draft.lines.filter((_, i) => i !== index) });
                                focus(null);
                              }
                            : undefined
                        }
                        apply={(l) => {
                          const lines = [...draft.lines];
                          lines[index] = l;
                          set({ ...draft, lines });
                          focus(null);
                        }}
                      />
                    ) : (
                      <>
                        <View style={s.row}>
                          <T size={25} w="semibold" style={s.flex}>
                            {draft.id ? 'Edit demand' : 'New demand'}
                          </T>
                          <Action icon="x" label="Cancel" onPress={back} />
                        </View>
                        <Card style={s.stack}>
                          <Field
                            label="Supplier"
                            value={draft.supplier}
                            hint="Search or enter a supplier"
                            onChange={(supplier) => {
                              set({ ...draft, supplier });
                              hints(true);
                            }}
                          />
                          {suggest &&
                            (suppliers.busy ? (
                              <ActivityIndicator />
                            ) : suppliers.error ? (
                              <T color={C.subtle}>Directory offline. Type a supplier name above.</T>
                            ) : (
                              sortedSuppliers(suppliers.data?.items ?? [], draft.supplier, false)
                                .filter((v) => v.isActive)
                                .slice(0, 3)
                                .map((v) => (
                                  <Action
                                    icon="truck"
                                    key={v.id}
                                    label={v.name}
                                    onPress={() => {
                                      set({ ...draft, supplier: v.name });
                                      hints(false);
                                    }}
                                  />
                                ))
                            ))}
                        </Card>
                        {draft.lines.length < 200 && (
                          <Button
                            label="+  Add item or restock"
                            onPress={() => {
                              hints(false);
                              focus(draft.lines.length);
                            }}
                          />
                        )}
                        <DraftLines d={draft} edit={focus} />
                        <Field
                          label="Supplier notes"
                          hint="Delivery instructions (optional)"
                          value={draft.notes}
                          limit={400}
                          onChange={(notes) => set({ ...draft, notes })}
                        />
                        {demandProblem(draft) ? (
                          <T color={C.subtle}>{demandProblem(draft)}</T>
                        ) : (
                          <Button
                            label={draft.id ? 'Save changes' : 'Save demand'}
                            onPress={() => void save(draft)}
                          />
                        )}
                      </>
                    )
                  ) : (
                    selected && (
                      <>
                        <View style={[s.row, { justifyContent: 'space-between' }]}>
                          <Action icon="chevron-left" label="History" onPress={back} />
                          <Action icon="edit" label="Edit" onPress={() => start(selected)} />
                        </View>
                        <T size={26} w="semibold">
                          {selected.supplier}
                        </T>
                        <Badge tone="ok">Saved · Version {selected.version}</Badge>
                        <T size={13} color={C.subtle}>
                          {dateLabel(selected)} · {selected.id}
                        </T>
                        <DraftLines d={selected} />
                        {!!selected.notes && (
                          <Card style={s.stack}>
                            <T w="semibold">Supplier notes</T>
                            <T>{selected.notes}</T>
                          </Card>
                        )}
                        <Segmented<Paper>
                          options={[
                            ['A4', 'A4'],
                            ['58', '58 mm'],
                            ['80', '80 mm'],
                          ]}
                          value={paper}
                          onChange={width}
                        />
                        <T color={C.subtle} size={13}>
                          Match this size in your system print dialog.
                        </T>
                        <Button
                          label={web ? 'Print or save PDF' : 'Print demand'}
                          onPress={() =>
                            void run('Opening print dialog', () => output(selected, paper, false))
                          }
                        />
                        {!web && (
                          <Button
                            kind="ghost"
                            label="Share A4 PDF"
                            onPress={() =>
                              void run('Preparing PDF', () => output(selected, paper, true))
                            }
                          />
                        )}
                        <Action
                          icon="copy"
                          label="Copy to new demand"
                          onPress={() => start({ ...selected, id: '', version: 0, updated: '' })}
                        />
                      </>
                    )
                  )}
                </>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
const s = StyleSheet.create({
  page: { padding: 18, gap: 14, paddingBottom: 48 },
  stack: { gap: 10 },
  flex: { flex: 1, minWidth: 0 },
  divider: { paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  field: {
    minHeight: 48,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 13,
    backgroundColor: C.surface,
    fontFamily: F.regular,
    fontSize: 16,
    color: C.ink,
  },
});
