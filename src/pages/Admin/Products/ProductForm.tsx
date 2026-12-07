import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { Upload, X, ArrowLeft, GripVertical, AlertCircle } from 'lucide-react';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OptionSelect } from '../../../components/OptionSelect';
import { AdminDialog } from '../../../components/AdminDialog/AdminDialog';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/sonner';
import { guessSizeLabel } from '../../../../shared/productVariants.utils';
import { compressImages } from '../../../utils/imageCompression.utils';
import { SITE_URL } from '../../../constants/site.constants';
import {
 brandedTitle,
 buildProductSeo,
 SEO_DESCRIPTION_MAX_LENGTH,
 SEO_TITLE_MAX_LENGTH,
} from '../../../../shared/seo/seo.utils';

interface ProductFormValues {
 name: string;
 name_en: string;
 name_de: string;
 price: string;
 sku: string;
 category: string;
 description: string;
 description_en: string;
 description_de: string;
 lowStockThreshold: string;
 trackStock: boolean;
 seoTitle: string;
 seoDescription: string;
}

interface UploadedImage {
 storageId: Id<'_storage'>;
 url: string;
}

export const ProductForm: React.FC = () => {
 const { id } = useParams<{ id: string }>();
 const isEditing = Boolean(id);
 const navigate = useNavigate();

 const catalog = useQuery(api.products.listAdmin);
 const existingProduct = isEditing
 ? catalog?.find((product) => product._id === id)
 : undefined;

 const categories = useQuery(api.categories.getAll);
 const categoriesLoading = categories === undefined;

 const createProduct = useMutation(api.products.createProduct);
 const updateProduct = useMutation(api.products.updateProduct);
 const generateUploadUrl = useMutation(api.products.generateProductImageUploadUrl);
 const addVariant = useMutation(api.products.addVariant);
 const updateVariant = useMutation(api.products.updateVariant);
 const linkVariant = useMutation(api.products.linkVariant);
 const unlinkVariant = useMutation(api.products.unlinkVariant);
 const setProductActive = useMutation(api.products.setProductActive);
 const archiveProduct = useMutation(api.products.archiveProduct);
 const restoreProduct = useMutation(api.products.restoreProduct);

 const variantGroup = useQuery(
 api.products.listVariantGroup,
 isEditing && id ? { id: id as Id<'products'> } : 'skip',
 );
 const isGrouped = (variantGroup?.length ?? 0) > 0;

 const [images, setImages] = useState<UploadedImage[]>([]);
 const [uploading, setUploading] = useState(false);
 const [compressing, setCompressing] = useState(false);
 const [submitError, setSubmitError] = useState<string | null>(null);
 const [dragIndex, setDragIndex] = useState<number | null>(null);
 const [sourceSize, setSourceSize] = useState('');
 const [newSize, setNewSize] = useState('');
 const [newPrice, setNewPrice] = useState('');
 const [variantBusy, setVariantBusy] = useState(false);
 const [rowEdits, setRowEdits] = useState<
 Record<string, { size: string; price: string }>
 >({});
 const [savingRows, setSavingRows] = useState<Record<string, boolean>>({});
 const [linkProductId, setLinkProductId] = useState('');
 const [linkSize, setLinkSize] = useState('');
 const [linkBusy, setLinkBusy] = useState(false);
 const [dialogBusy, setDialogBusy] = useState(false);
 const [archivingMember, setArchivingMember] = useState<{
 _id: string;
 name: string;
 } | null>(null);
 const [unlinkingMember, setUnlinkingMember] = useState<{
 _id: string;
 name: string;
 } | null>(null);

 const {
 register,
 handleSubmit,
 reset,
 control,
 watch,
 setValue,
 formState: { errors, isSubmitting },
 } = useForm<ProductFormValues>({
 defaultValues: {
 name: '',
 name_en: '',
 name_de: '',
 price: '',
 sku: '',
 category: '',
 description: '',
 description_en: '',
 description_de: '',
 lowStockThreshold: '5',
 trackStock: true,
 seoTitle: '',
 seoDescription: '',
 },
 });

 // Populate form when editing
 useEffect(() => {
 if (existingProduct) {
 reset({
 name: existingProduct.name,
 name_en: existingProduct.name_en ?? '',
 name_de: existingProduct.name_de ?? '',
 price: String(existingProduct.price),
 sku: existingProduct.sku ?? '',
 category: existingProduct.category ?? '',
 description: existingProduct.description ?? '',
 description_en: existingProduct.description_en ?? '',
 description_de: existingProduct.description_de ?? '',
 lowStockThreshold: String(existingProduct.lowStockThreshold ?? 5),
 trackStock: existingProduct.trackStock ?? true,
 seoTitle: existingProduct.seoTitle ?? '',
 seoDescription: existingProduct.seoDescription ?? '',
 });

 if (existingProduct.imageStorageIds && existingProduct.imageUrls) {
 const loaded: UploadedImage[] = existingProduct.imageStorageIds
 .map((storageId, i) => ({
 storageId,
 url: existingProduct.imageUrls[i] ?? '',
 }))
 .filter((img) => img.url.length > 0);
 setImages(loaded);
 }
 }
 }, [existingProduct, reset]);

 const handleFileUpload = async (files: FileList | null) => {
 if (!files || files.length === 0) return;

 setCompressing(true);
 setSubmitError(null);

 try {
 const fileArray = Array.from(files);
 const compressedFiles = await compressImages(fileArray);

 setCompressing(false);
 setUploading(true);

 const newImages: UploadedImage[] = [];

 for (const file of compressedFiles) {
 const postUrl = await generateUploadUrl({});

 const uploadResponse = await fetch(postUrl, {
 method: 'POST',
 headers: { 'Content-Type': file.type },
 body: file,
 });

 if (!uploadResponse.ok) {
 throw new Error(`Upload failed: ${uploadResponse.statusText}`);
 }

 const json = (await uploadResponse.json()) as { storageId: string };
 const storageId = json.storageId as Id<'_storage'>;

 // Get the URL for preview
 const previewUrl = URL.createObjectURL(file);
 newImages.push({ storageId, url: previewUrl });
 }

 setImages((prev) => [...prev, ...newImages]);
 } catch (err) {
 console.error('Image upload failed:', err);
 setSubmitError(err instanceof Error ? err.message : 'Încărcarea imaginii a eșuat.');
 } finally {
 setCompressing(false);
 setUploading(false);
 }
 };

 const removeImage = (index: number) => {
 setImages((prev) => prev.filter((_, i) => i !== index));
 };

 const handleDragStart = (index: number) => {
 setDragIndex(index);
 };

 const handleDragOver = (e: React.DragEvent, index: number) => {
 e.preventDefault();
 if (dragIndex === null || dragIndex === index) return;

 setImages((prev) => {
 const updated = [...prev];
 const [moved] = updated.splice(dragIndex, 1);
 updated.splice(index, 0, moved);
 return updated;
 });
 setDragIndex(index);
 };

 const handleDragEnd = () => {
 setDragIndex(null);
 };

 const onSubmit = async (values: ProductFormValues) => {
 setSubmitError(null);

 const price = parseFloat(values.price);
 if (isNaN(price) || price < 0) {
 setSubmitError('Prețul trebuie să fie un număr pozitiv valid.');
 return;
 }

 const lowStockThreshold = parseInt(values.lowStockThreshold);
 if (isNaN(lowStockThreshold) || lowStockThreshold < 0) {
 setSubmitError('Pragul de stoc minim trebuie să fie un număr valid, mai mare sau egal cu zero.');
 return;
 }

 const imageStorageIds = images.map((img) => img.storageId);

 try {
 if (isEditing && id) {
 await updateProduct({
 id: id as Id<'products'>,
 name: values.name,
 name_ro: values.name || undefined,
 name_en: values.name_en || undefined,
 name_de: values.name_de || undefined,
 price,
 sku: values.sku,
 category: values.category || undefined,
 description: values.description || undefined,
 description_ro: values.description || undefined,
 description_en: values.description_en || undefined,
 description_de: values.description_de || undefined,
 imageStorageIds: imageStorageIds.length > 0 ? imageStorageIds : undefined,
 lowStockThreshold,
 trackStock: values.trackStock,
 seoTitle: values.seoTitle,
 seoDescription: values.seoDescription,
 });
 } else {
 await createProduct({
 name: values.name,
 name_en: values.name_en || undefined,
 name_de: values.name_de || undefined,
 price,
 sku: values.sku,
 category: values.category || undefined,
 description: values.description || undefined,
 description_en: values.description_en || undefined,
 description_de: values.description_de || undefined,
 imageStorageIds: imageStorageIds.length > 0 ? imageStorageIds : undefined,
 lowStockThreshold,
 trackStock: values.trackStock,
 seoTitle: values.seoTitle,
 seoDescription: values.seoDescription,
 });
 }

 navigate('/admin/products');
 } catch (err) {
 const message = err instanceof Error ? err.message : 'Salvarea produsului a eșuat.';
 setSubmitError(message);
 }
 };

 const variantErrorMessage = (err: unknown) =>
 err instanceof Error ? err.message : 'Operația a eșuat.';

 const handleAddVariant = async () => {
 if (!id) return;
 setVariantBusy(true);
 try {
 await addVariant({
 sourceId: id as Id<'products'>,
 sourceSizeLabel: isGrouped ? undefined : sourceSize,
 sizeLabel: newSize,
 price: parseFloat(newPrice),
 });
 toast.success('Mărime adăugată.');
 setSourceSize('');
 setNewSize('');
 setNewPrice('');
 } catch (err) {
 toast.error(variantErrorMessage(err));
 } finally {
 setVariantBusy(false);
 }
 };

 const rowEdit = (member: { _id: string; sizeLabel?: string; price: number }) =>
 rowEdits[member._id] ?? {
 size: member.sizeLabel ?? '',
 price: String(member.price),
 };

 const rowDirty = (member: { _id: string; sizeLabel?: string; price: number }) => {
 const edit = rowEdit(member);
 return (
 edit.size !== (member.sizeLabel ?? '') ||
 edit.price !== String(member.price)
 );
 };

 const handleSaveVariantRow = async (member: {
 _id: string;
 sizeLabel?: string;
 price: number;
 }) => {
 const edit = rowEdit(member);
 setSavingRows((prev) => ({ ...prev, [member._id]: true }));
 try {
 await updateVariant({
 id: member._id as Id<'products'>,
 sizeLabel: edit.size,
 price: parseFloat(edit.price),
 });
 toast.success('Mărime salvată.');
 setRowEdits((prev) => {
 const next = { ...prev };
 delete next[member._id];
 return next;
 });
 // Keep the main price field in sync so a later product save cannot
 // push a stale price back over this edit.
 if (member._id === id) setValue('price', edit.price);
 } catch (err) {
 toast.error(variantErrorMessage(err));
 } finally {
 setSavingRows((prev) => ({ ...prev, [member._id]: false }));
 }
 };

 const linkableProducts = useMemo(
 () =>
 (catalog ?? [])
 .filter(
 (product) =>
 product._id !== id &&
 !product.variantGroupId &&
 product.status !== 'archived',
 )
 .sort((a, b) => a.name.localeCompare(b.name)),
 [catalog, id],
 );

 // Guess the source size once from the current product name.
 useEffect(() => {
 if (isEditing && existingProduct && !isGrouped && !sourceSize) {
 const guess = guessSizeLabel(existingProduct.name);
 if (guess) setSourceSize(guess);
 }
 }, [isEditing, existingProduct, isGrouped, sourceSize]);

 const handleLinkVariant = async () => {
 if (!id || !linkProductId) return;
 setLinkBusy(true);
 try {
 await linkVariant({
 sourceId: id as Id<'products'>,
 productId: linkProductId as Id<'products'>,
 sourceSizeLabel: isGrouped ? undefined : sourceSize,
 sizeLabel: linkSize,
 });
 toast.success('Produs legat ca mărime.');
 setLinkProductId('');
 setLinkSize('');
 } catch (err) {
 toast.error(variantErrorMessage(err));
 } finally {
 setLinkBusy(false);
 }
 };

 const runMemberAction = async (
 memberId: string,
 action: () => Promise<unknown>,
 success: string,
 ) => {
 setSavingRows((prev) => ({ ...prev, [memberId]: true }));
 try {
 await action();
 toast.success(success);
 } catch (err) {
 toast.error(variantErrorMessage(err));
 } finally {
 setSavingRows((prev) => ({ ...prev, [memberId]: false }));
 }
 };

 const confirmArchiveMember = async () => {
 if (!archivingMember) return;
 setDialogBusy(true);
 try {
 await archiveProduct({ id: archivingMember._id as Id<'products'> });
 toast.success('Produs arhivat.');
 setArchivingMember(null);
 } catch (err) {
 toast.error(variantErrorMessage(err));
 } finally {
 setDialogBusy(false);
 }
 };

 const confirmUnlinkMember = async () => {
 if (!unlinkingMember) return;
 setDialogBusy(true);
 try {
 await unlinkVariant({ id: unlinkingMember._id as Id<'products'> });
 toast.success('Produs scos din grup.');
 setUnlinkingMember(null);
 } catch (err) {
 toast.error(variantErrorMessage(err));
 } finally {
 setDialogBusy(false);
 }
 };

 const isLoading = isEditing && catalog === undefined;

 const seoPreview = buildProductSeo(
 {
 _id: id ?? 'produs-nou',
 name: watch('name') || 'Produs nou',
 name_ro: watch('name'),
 description_ro: watch('description'),
 price: parseFloat(watch('price')) || 0,
 seoTitle: watch('seoTitle'),
 seoDescription: watch('seoDescription'),
 trackStock: watch('trackStock'),
 },
 SITE_URL,
 'ro',
 );

 const pageTitle = useMemo(() => {
 if (isEditing) {
 return existingProduct ? `Editează: ${existingProduct.name}` : 'Editează produs';
 }
 return 'Produs nou';
 }, [isEditing, existingProduct]);

 if (isLoading) {
 return (
 <div className="flex items-center justify-center py-20">
 <p className="text-muted-foreground">Se încarcă produsul...</p>
 </div>
 );
 }

 const linkExistingSection = (
 <div className="rounded-lg border border-border bg-card p-3">
 <h4 className="text-sm font-semibold text-foreground">
 Legă un produs existent
 </h4>
 <p className="mt-1 text-xs text-muted-foreground">
 Produsul legat își păstrează prețul, stocul și istoricul.
 </p>
 <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
 <div>
 <Label htmlFor="linkProduct">Produs</Label>
 <OptionSelect
 id="linkProduct"
 wrapperClassName="mt-1 w-full"
 className="rounded-lg px-3 py-2.5"
 value={linkProductId}
 onValueChange={(value) => {
 setLinkProductId(value);
 const guess = guessSizeLabel(
 linkableProducts.find((product) => product._id === value)
 ?.name ?? '',
 );
 setLinkSize(guess ?? '');
 }}
 options={[
 { value: '', label: 'Alege un produs' },
 ...linkableProducts.map((product) => ({
 value: product._id,
 label: `${product.name}${product.sku ? ` — ${product.sku}` : ''}`,
 })),
 ]}
 />
 </div>
 <div>
 <Label htmlFor="linkSize">Mărime</Label>
 <Input
 id="linkSize"
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="ex. 15x20 cm"
 value={linkSize}
 onChange={(e) => setLinkSize(e.target.value)}
 />
 </div>
 <div className="flex items-end">
 <Button
 type="button"
 variant="outline"
 disabled={
 linkBusy ||
 !linkProductId ||
 !linkSize.trim() ||
 (!isGrouped && !sourceSize.trim())
 }
 onClick={handleLinkVariant}
 className="rounded-lg px-4 py-2 text-sm"
 >
 {linkBusy ? 'Se leagă...' : 'Leagă ca mărime'}
 </Button>
 </div>
 </div>
 </div>
 );

 if (isEditing && !existingProduct) {
 return (
 <div className="text-center py-20">
 <p className="text-red-600 dark:text-red-400 mb-4">Produsul nu a fost găsit.</p>
 <Button
 variant="link"
 onClick={() => navigate('/admin/products')}
 className="text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-400 font-medium text-sm"
 >
 Înapoi la produse
 </Button>
 </div>
 );
 }

 return (
 <section className="max-w-2xl">
 <Button
 variant="ghost"
 onClick={() => navigate('/admin/products')}
 className="mb-4 h-auto gap-1 px-0 text-sm text-muted-foreground hover:bg-transparent hover:text-stone-700 dark:hover:text-stone-300"
 >
 <ArrowLeft className="size-4" />
 Înapoi la produse
 </Button>

 <h1 className="text-2xl md:text-3xl font-medium font-serif text-foreground mb-6">{pageTitle}</h1>

 <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
 {/* Name */}
 <div>
 <Label htmlFor="name">
 Numele produsului (română) <span className="text-red-500">*</span>
 </Label>
 <Input
 id="name"
 type="text"
 className={`mt-1 h-auto w-full rounded-lg px-3 py-2.5 ${
 errors.name ? 'border-red-400' : ''
 }`}
 placeholder="de ex. Tocător din Stejar"
 {...register('name', { required: 'Numele produsului este obligatoriu' })}
 />
 {errors.name && (
 <p className="mt-1 text-xs text-red-600 dark:text-red-400 ">{errors.name.message}</p>
 )}
 </div>

 {/* English Name */}
 <div>
 <Label htmlFor="name_en">Numele produsului (engleză)</Label>
 <Input
 id="name_en"
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="de ex. Oak Cutting Board"
 {...register('name_en')}
 />
 </div>

 {/* German Name */}
 <div>
 <Label htmlFor="name_de">Numele produsului (germană)</Label>
 <Input
 id="name_de"
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="de ex. Eichen Schneidebrett"
 {...register('name_de')}
 />
 </div>

 {/* SKU */}
 <div>
 <Label htmlFor="sku">SKU</Label>
 <Input
 id="sku"
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="de ex. TCDS-01"
 {...register('sku')}
 />
 <p className="mt-1 text-xs text-muted-foreground">
 {isEditing
 ? 'Se normalizează automat la majuscule.'
 : 'Lăsat gol, se generează automat din numele produsului (de ex. TCDS-01).'}
 </p>
 </div>

 {/* Price */}
 <div>
 <Label htmlFor="price">
 Preț (RON) <span className="text-red-500">*</span>
 </Label>
 <Input
 id="price"
 type="number"
 step="0.01"
 min="0"
 className={`mt-1 h-auto w-full rounded-lg px-3 py-2.5 ${
 errors.price ? 'border-red-400' : ''
 }`}
 placeholder="0.00"
 {...register('price', { required: 'Prețul este obligatoriu' })}
 />
 {errors.price && (
 <p className="mt-1 text-xs text-red-600 dark:text-red-400 ">{errors.price.message}</p>
 )}
 </div>

 {/* Sizes */}
 <div className="grid grid-cols-1 gap-4 p-4 bg-stone-50 dark:bg-stone-800 rounded-lg border border-border">
 <div>
 <h3 className="text-sm font-semibold text-foreground">Mărimi și prețuri</h3>
 {!isEditing && (
 <p className="mt-1 text-xs text-muted-foreground">
 Salvează produsul, apoi poți adăuga mărimi.
 </p>
 )}
 </div>

 {isEditing && !isGrouped && (
 <>
 <p className="text-xs text-muted-foreground">
 Numele produsului primește mărimea la final, ca să se vadă clar în
 comenzi, POS și stocuri.
 </p>
 <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
 <div>
 <Label htmlFor="sourceSize">Mărimea acestui produs</Label>
 <Input
 id="sourceSize"
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="ex. 15x20 cm"
 value={sourceSize}
 onChange={(e) => setSourceSize(e.target.value)}
 />
 </div>
 <div>
 <Label htmlFor="newSize">Mărime nouă</Label>
 <Input
 id="newSize"
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="ex. 36x38 cm"
 value={newSize}
 onChange={(e) => setNewSize(e.target.value)}
 />
 </div>
 <div>
 <Label htmlFor="newPrice">Preț (RON)</Label>
 <Input
 id="newPrice"
 type="number"
 step="0.01"
 min="0"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="0.00"
 value={newPrice}
 onChange={(e) => setNewPrice(e.target.value)}
 />
 </div>
 </div>
 <div>
 <Button
 type="button"
 variant="outline"
 disabled={variantBusy || !newSize.trim() || !newPrice.trim() || !sourceSize.trim()}
 onClick={handleAddVariant}
 className="rounded-lg px-4 py-2 text-sm"
 >
 {variantBusy ? 'Se adaugă...' : 'Adaugă mărime'}
 </Button>
 </div>
 {linkExistingSection}
 </>
 )}

 {isEditing && isGrouped && variantGroup && (
 <>
 <div className="space-y-3">
 {variantGroup.map((member) => {
 const edit = rowEdit(member);
 const dirty = rowDirty(member);
 const saving = savingRows[member._id] ?? false;
 const isCurrent = member._id === id;
 return (
 <div
 key={member._id}
 className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 md:flex-row md:items-end md:gap-3"
 >
 <div className="flex-1">
 <Label htmlFor={`size-${member._id}`}>
 Mărime{' '}
 {isCurrent && (
 <span className="text-xs font-normal text-muted-foreground">
 (Acest produs)
 </span>
 )}
 </Label>
 <Input
 id={`size-${member._id}`}
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2"
 value={edit.size}
 onChange={(e) =>
 setRowEdits((prev) => ({
 ...prev,
 [member._id]: { ...edit, size: e.target.value },
 }))
 }
 />
 </div>
 <div className="md:w-28">
 <Label htmlFor={`price-${member._id}`}>Preț (RON)</Label>
 <Input
 id={`price-${member._id}`}
 type="number"
 step="0.01"
 min="0"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2"
 value={edit.price}
 onChange={(e) =>
 setRowEdits((prev) => ({
 ...prev,
 [member._id]: { ...edit, price: e.target.value },
 }))
 }
 />
 </div>
 <div className="md:w-20">
 <span className="block text-sm font-medium text-stone-700 dark:text-stone-300">
 Stoc
 </span>
 <p className="mt-1 rounded-lg border border-border bg-muted px-3 py-2 text-sm tabular-nums text-stone-700 dark:text-stone-300">
 {member.trackStock === false ? '∞' : (member.stock ?? 0)}
 </p>
 </div>
 <div className="md:w-24">
 <span className="block text-sm font-medium text-stone-700 dark:text-stone-300">
 Stare
 </span>
 <Badge className="mt-1 rounded-md border-0 bg-stone-100 px-2 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:bg-stone-700 dark:text-stone-200 dark:hover:bg-stone-700">
 {member.status === 'archived'
 ? 'Arhivat'
 : member.status === 'inactive'
 ? 'Inactiv'
 : 'Activ'}
 </Badge>
 </div>
 <div className="flex flex-wrap items-center gap-2">
 <Button
 type="button"
 variant="outline"
 disabled={!dirty || saving}
 onClick={() => handleSaveVariantRow(member)}
 className="rounded-lg px-3 py-2 text-sm"
 >
 {saving ? 'Se salvează...' : 'Salvează'}
 </Button>
 {!isCurrent && (
 <Button
 type="button"
 variant="ghost"
 asChild
 className="px-2 text-sm text-amber-700 hover:text-amber-800 dark:text-amber-400"
 >
 <Link to={`/admin/products/${member._id}`}>Editează</Link>
 </Button>
 )}
 {member.status === 'archived' ? (
 <Button
 type="button"
 variant="ghost"
 disabled={saving}
 onClick={() =>
 runMemberAction(
 member._id,
 () =>
 restoreProduct({
 id: member._id as Id<'products'>,
 }),
 'Produs restaurat.',
 )
 }
 className="px-2 text-sm"
 >
 Restaurează
 </Button>
 ) : (
 <>
 <Button
 type="button"
 variant="ghost"
 disabled={saving}
 onClick={() =>
 runMemberAction(
 member._id,
 () =>
 setProductActive({
 id: member._id as Id<'products'>,
 active: member.status !== 'active',
 }),
 'Stare actualizată.',
 )
 }
 className="px-2 text-sm"
 >
 {member.status === 'active' ? 'Dezactivează' : 'Activează'}
 </Button>
 <Button
 type="button"
 variant="ghost"
 disabled={saving}
 onClick={() => setArchivingMember(member)}
 className="px-2 text-sm text-amber-800 hover:bg-amber-50 hover:text-amber-800 dark:text-amber-300 dark:hover:bg-amber-950/60"
 >
 Arhivează
 </Button>
 </>
 )}
 <Button
 type="button"
 variant="ghost"
 disabled={saving}
 onClick={() => setUnlinkingMember(member)}
 className="px-2 text-sm text-red-600 hover:bg-red-50 hover:text-red-600 dark:text-red-400 dark:hover:bg-red-950/50"
 >
 Scoate din grup
 </Button>
 </div>
 </div>
 );
 })}
 </div>

 <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
 <div>
 <Label htmlFor="newSize">Mărime nouă</Label>
 <Input
 id="newSize"
 type="text"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="ex. 36x38 cm"
 value={newSize}
 onChange={(e) => setNewSize(e.target.value)}
 />
 </div>
 <div>
 <Label htmlFor="newPrice">Preț (RON)</Label>
 <Input
 id="newPrice"
 type="number"
 step="0.01"
 min="0"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="0.00"
 value={newPrice}
 onChange={(e) => setNewPrice(e.target.value)}
 />
 </div>
 <div className="flex items-end">
 <Button
 type="button"
 variant="outline"
 disabled={variantBusy || !newSize.trim() || !newPrice.trim()}
 onClick={handleAddVariant}
 className="rounded-lg px-4 py-2 text-sm"
 >
 {variantBusy ? 'Se adaugă...' : 'Adaugă mărime'}
 </Button>
 </div>
 </div>
 <p className="text-xs text-muted-foreground">
 Mărimea nouă pornește cu stoc 0. Adaugă stocul din{' '}
 <Link to="/admin/inventory" className="text-amber-700 dark:text-amber-400 underline">
 Stocuri
 </Link>
 .
 </p>
 {linkExistingSection}
 </>
 )}
 </div>

 {/* Stock Management */}
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-stone-50 dark:bg-stone-800 rounded-lg border border-border">
 <div className="sm:col-span-2">
 <h3 className="text-sm font-semibold text-foreground mb-3">Gestionare stoc</h3>
 </div>
 
 {isEditing && existingProduct ? (
 <div className="sm:col-span-2">
 <span className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1">
 Stare
 </span>
 <p className="w-full rounded-lg border border-border bg-muted px-3 py-2.5 text-sm text-stone-700 dark:text-stone-300">
 {existingProduct.status === 'archived'
 ? 'Arhivat'
 : existingProduct.status === 'inactive'
 ? 'Inactiv'
 : 'Activ'}
 </p>
 </div>
 ) : null}

 <div>
 <span className="block text-sm font-medium text-stone-700 dark:text-stone-300 mb-1">
 Stoc disponibil online
 </span>
 {isEditing ? (
 <p className="w-full rounded-lg border border-border bg-muted px-3 py-2.5 text-sm text-stone-700 dark:text-stone-300 tabular-nums">
 {existingProduct?.stock ?? 0}
 </p>
 ) : null}
 <p className="mt-1 text-xs text-muted-foreground">
 Stocul se gestionează din{' '}
 <Link to="/admin/inventory" className="text-amber-700 dark:text-amber-400 underline">
 Stocuri
 </Link>{' '}
 (intrare, ajustare, inventariere).
 </p>
 </div>

 <div>
 <Label htmlFor="lowStockThreshold">Prag stoc minim</Label>
 <Input
 id="lowStockThreshold"
 type="number"
 min="0"
 step="1"
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="5"
 {...register('lowStockThreshold')}
 />
 <p className="mt-1 text-xs text-muted-foreground">Alertă când stocul scade sub acest număr</p>
 </div>

 <div className="sm:col-span-2">
 <label className="flex items-center gap-2 cursor-pointer" htmlFor="trackStock">
 <Controller
 name="trackStock"
 control={control}
 render={({ field }) => (
 <Checkbox
 id="trackStock"
 checked={field.value}
 onCheckedChange={field.onChange}
 onBlur={field.onBlur}
 ref={field.ref}
 className="size-4"
 />
 )}
 />
 <span className="text-sm font-medium text-stone-700 dark:text-stone-300 ">Evidențiază stocul pentru acest produs</span>
 </label>
 <p className="mt-1 ml-6 text-xs text-muted-foreground">Debifează pentru produse nelimitate/digitale</p>
 </div>
 </div>

 {/* Category */}
 <div>
 <Label htmlFor="category">Categorie</Label>
 {categoriesLoading ? (
 <div className="mt-1 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-2.5 text-sm text-stone-400 dark:text-stone-500 ">
 Se încarcă categoriile...
 </div>
 ) : categories && categories.length > 0 ? (
 <Controller
 name="category"
 control={control}
 render={({ field }) => (
 <OptionSelect
 id="category"
 wrapperClassName="mt-1 w-full"
 className="rounded-lg px-3 py-2.5"
 value={field.value}
 onValueChange={field.onChange}
 options={[
 { value: '', label: 'Alege o categorie' },
 ...categories.map((cat) => ({ value: cat.name, label: cat.name })),
 ]}
 />
 )}
 />
 ) : (
 <Alert variant="warning" className="mt-1 text-amber-700 dark:text-amber-400 ">
 <AlertCircle className="size-4" />
 <AlertDescription>
 Nu există categorii. Creează mai întâi o categorie în secțiunea Categorii.
 </AlertDescription>
 </Alert>
 )}
 </div>

 {/* Description */}
 <div>
 <Label htmlFor="description">Descriere (română)</Label>
 <Textarea
 id="description"
 rows={4}
 className="mt-1 w-full rounded-lg px-3 py-2.5 resize-y"
 placeholder="Descriere produs..."
 {...register('description')}
 />
 </div>

 {/* English Description */}
 <div>
 <Label htmlFor="description_en">Descriere (engleză)</Label>
 <Textarea
 id="description_en"
 rows={4}
 className="mt-1 w-full rounded-lg px-3 py-2.5 resize-y"
 placeholder="Descriere produs în engleză..."
 {...register('description_en')}
 />
 </div>

 {/* German Description */}
 <div>
 <Label htmlFor="description_de">Descriere (germană)</Label>
 <Textarea
 id="description_de"
 rows={4}
 className="mt-1 w-full rounded-lg px-3 py-2.5 resize-y"
 placeholder="Descriere produs în germană..."
 {...register('description_de')}
 />
 </div>

 <div className="grid grid-cols-1 gap-4 p-4 bg-stone-50 dark:bg-stone-800 rounded-lg border border-border">
 <div>
 <h3 className="text-sm font-semibold text-foreground">SEO (opțional)</h3>
 <p className="mt-1 text-xs text-muted-foreground">
 Dacă lași câmpurile goale, titlul și descrierea din căutări se generează automat din numele și descrierea în română.
 </p>
 </div>

 <div>
 <Label htmlFor="seoTitle">Titlu SEO în română (max. {SEO_TITLE_MAX_LENGTH} caractere)</Label>
 <Input
 id="seoTitle"
 type="text"
 maxLength={SEO_TITLE_MAX_LENGTH}
 className="mt-1 h-auto w-full rounded-lg px-3 py-2.5"
 placeholder="de ex. Tocător din stejar lucrat manual"
 {...register('seoTitle')}
 />
 </div>

 <div>
 <Label htmlFor="seoDescription">Descriere SEO în română (max. {SEO_DESCRIPTION_MAX_LENGTH} caractere)</Label>
 <Textarea
 id="seoDescription"
 rows={2}
 maxLength={SEO_DESCRIPTION_MAX_LENGTH}
 className="mt-1 w-full rounded-lg px-3 py-2.5 resize-y"
 placeholder="Descriere afișată în rezultatele căutării..."
 {...register('seoDescription')}
 />
 </div>

 <div
 className="rounded-lg border border-stone-200 dark:border-stone-700 bg-card p-3"
 data-testid="seo-preview"
 >
 <p className="text-[10px] font-semibold uppercase tracking-widest text-stone-400 dark:text-stone-500">
 Previzualizare orientativă — Google poate rescrie sau trunchia rezultatul. Suprascrierile se aplică doar pentru română; în engleză și germană se generează din traduceri.
 </p>
 <p className="mt-1 text-sm font-medium text-blue-700 dark:text-blue-300">
 {brandedTitle(seoPreview.title, 'Hawaii Woodworking')}
 </p>
 <p className="text-xs text-green-700 dark:text-green-400">
 {SITE_URL}{seoPreview.canonicalPath}
 </p>
 <p className="mt-1 text-xs leading-5 text-stone-600 dark:text-stone-300">
 {seoPreview.description}
 </p>
 </div>
 </div>

 {/* Images */}
 <div>
 <Label className="mb-2 block">Imagini</Label>

 {/* Image grid */}
 {images.length > 0 && (
 <div className="grid grid-cols-3 gap-3 mb-3 sm:grid-cols-4">
 {images.map((img, index) => (
 <div
 key={`${img.storageId}-${index}`}
 draggable
 onDragStart={() => handleDragStart(index)}
 onDragOver={(e) => handleDragOver(e, index)}
 onDragEnd={handleDragEnd}
 className={`relative group aspect-square rounded-lg overflow-hidden border-2 cursor-grab active:cursor-grabbing transition-all ${
 dragIndex === index
 ? 'border-amber-500 opacity-50'
 : 'border-stone-200 dark:border-stone-800 hover:border-stone-300 dark:hover:border-stone-700'
 }`}
 >
 <img
 src={img.url}
 alt={`Imagine produs ${index + 1}`}
 className="h-full w-full object-cover"
 />
 <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors" />
 <Button
 type="button"
 variant="destructive"
 size="icon"
 onClick={() => removeImage(index)}
 className="absolute top-1 right-1 h-auto w-auto rounded-full bg-red-600 p-1 opacity-0 transition-opacity hover:bg-red-700 group-hover:opacity-100"
 aria-label={`Șterge imaginea ${index + 1}`}
 >
 <X className="size-3" />
 </Button>
 <div className="absolute top-1 left-1 opacity-0 group-hover:opacity-70 transition-opacity">
 <GripVertical className="size-4 text-white drop-shadow" />
 </div>
 {index === 0 && (
 <Badge className="absolute bottom-1 left-1 rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-medium">
 Principală
 </Badge>
 )}
 </div>
 ))}
 </div>
 )}

 {/* Upload area */}
 <label
 className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-6 cursor-pointer transition-colors ${
 uploading || compressing
 ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/60 '
 : 'border-stone-300 dark:border-stone-700 hover:border-stone-400 bg-white dark:bg-stone-900 '
 }`}
 >
 <Upload className="size-6 text-stone-400 dark:text-stone-500 mb-2" />
 <span className="text-sm text-muted-foreground">
 {compressing ? 'Se comprimă imaginile...' : uploading ? 'Se încarcă...' : 'Apasă pentru a încărca imagini'}
 </span>
 <span className="text-xs text-stone-400 dark:text-stone-500 mt-1">PNG, JPG, WebP</span>
 <Input
 type="file"
 accept="image/*"
 multiple
 className="hidden"
 disabled={uploading || compressing}
 onChange={(e) => handleFileUpload(e.target.files)}
 />
 </label>
 </div>

 {/* Error */}
 {submitError && (
 <Alert variant="destructive">
 <AlertDescription>{submitError}</AlertDescription>
 </Alert>
 )}

 {/* Actions */}
 <div className="flex items-center gap-3 pt-2">
 <Button variant="brand"
 type="submit"
 disabled={isSubmitting || uploading}
 className="rounded-lg px-6 py-2.5"
 >
 {isSubmitting
 ? 'Se salvează...'
 : isEditing
 ? 'Actualizează produsul'
 : 'Creează produsul'}
 </Button>
 <Button
 type="button"
 variant="outline"
 onClick={() => navigate('/admin/products')}
 className="rounded-lg px-6 py-2.5 text-sm font-medium"
 >
 Anulează
 </Button>
 </div>
 </form>

 {archivingMember ? (
 <AdminDialog
 title="Arhivează produs"
 onClose={() => setArchivingMember(null)}
 >
 <p className="text-sm leading-6 text-stone-600 dark:text-stone-300 ">
 Arhivezi „{archivingMember.name}”? Produsul dispare din magazin și
 POS, iar stocul rămas devine informativ.
 </p>
 <div className="mt-5 flex justify-end gap-2">
 <Button
 type="button"
 variant="ghost"
 onClick={() => setArchivingMember(null)}
 className="rounded-lg px-4 py-2.5 text-sm font-medium text-stone-600 dark:text-stone-300 "
 >
 Anulează
 </Button>
 <Button
 type="button"
 disabled={dialogBusy}
 onClick={confirmArchiveMember}
 className="rounded-lg px-4 py-2.5 text-sm font-semibold"
 >
 {dialogBusy ? 'Se arhivează...' : 'Arhivează'}
 </Button>
 </div>
 </AdminDialog>
 ) : null}

 {unlinkingMember ? (
 <AdminDialog
 title="Scoate din grup"
 onClose={() => setUnlinkingMember(null)}
 >
 <p className="text-sm leading-6 text-stone-600 dark:text-stone-300 ">
 Scoți „{unlinkingMember.name}" din grupul de mărimi? Produsul devine
 din nou un produs separat, cu prețul, stocul și istoricul lui.
 </p>
 <div className="mt-5 flex justify-end gap-2">
 <Button
 type="button"
 variant="ghost"
 onClick={() => setUnlinkingMember(null)}
 className="rounded-lg px-4 py-2.5 text-sm font-medium text-stone-600 dark:text-stone-300 "
 >
 Anulează
 </Button>
 <Button
 type="button"
 disabled={dialogBusy}
 onClick={confirmUnlinkMember}
 className="rounded-lg px-4 py-2.5 text-sm font-semibold"
 >
 {dialogBusy ? 'Se scoate...' : 'Scoate din grup'}
 </Button>
 </div>
 </AdminDialog>
 ) : null}
 </section>
 );
};
