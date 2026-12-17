import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { useForm, Controller } from 'react-hook-form';
import type { Control, Path, RegisterOptions } from 'react-hook-form';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth, useSignIn, useSignUp, useUser } from '@clerk/clerk-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../../convex/_generated/api';
import { useShipping } from '../../context/ShippingContext';
import type { Address, ShippingFormData } from '../../types/shipping.types';
import { useCart } from '../../context/CartContext';
import { useCustomerProfile } from '../../hooks/useCustomerProfile';
import { useShippingSettings } from '../../hooks/useShippingSettings';
import { SearchableSelect } from '../../components/SearchableSelect/SearchableSelect';
import { identifyAnalytics, trackAnalytics } from '../../utils/analytics.utils';
import { JUDETE, LOCALITATI_BY_JUDET } from '../../constants/romania.constants';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { FieldError, FieldLabel } from '@/components/ui/field';
import { OptionSelect } from '../../components/OptionSelect';
import { CartStockNotice } from '../../components/CartStockNotice';

const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

const COUNTRIES = [
 'România',
 'Austria',
 'Belgium',
 'Bulgaria',
 'Croatia',
 'Czech Republic',
 'Denmark',
 'Estonia',
 'Finland',
 'France',
 'Germany',
 'Greece',
 'Hungary',
 'Ireland',
 'Italy',
 'Latvia',
 'Lithuania',
 'Luxembourg',
 'Netherlands',
 'Poland',
 'Portugal',
 'Slovakia',
 'Slovenia',
 'Spain',
 'Sweden',
 'United Kingdom',
 'United States',
] as const;

interface InputFieldProps {
 label: string;
 id: string;
 type?: string;
 placeholder?: string;
 autoComplete?: React.InputHTMLAttributes<HTMLInputElement>['autoComplete'];
 error?: string;
 hint?: string;
 required?: boolean;
 readOnly?: boolean;
 registration: ReturnType<ReturnType<typeof useForm>['register']>;
}

const InputField: React.FC<InputFieldProps> = ({
 label,
 id,
 type = 'text',
 placeholder,
 autoComplete,
 error,
 hint,
 required = false,
 readOnly = false,
 registration,
}) => (
 <div>
 <FieldLabel variant="caps" htmlFor={id}>
 {label}
 {required && <span className="text-red-500 ml-0.5">*</span>}
 </FieldLabel>
 <Input
 id={id}
 type={type}
 placeholder={placeholder}
 autoComplete={autoComplete}
 required={required}
 readOnly={readOnly}
 aria-invalid={error ? true : undefined}
 aria-describedby={error ? `${id}-error` : undefined}
 className={`h-auto w-full rounded-md border px-3.5 py-2.5 text-sm text-stone-900 dark:text-stone-50 transition-all duration-200 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/40 ${
 error ? 'border-red-400 focus:ring-red-400/40' : 'border-stone-300 dark:border-stone-600 '
 } ${readOnly ? 'bg-stone-50 dark:bg-stone-800/60 text-stone-500 dark:text-stone-400' : ''}`}
 {...registration}
 />
 {error ? (
 <FieldError id={`${id}-error`} className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</FieldError>
 ) : hint ? (
 <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
 ) : null}
 </div>
);

interface SelectFieldProps {
 label: string;
 id: string;
 options: readonly string[];
 autoComplete?: string;
 error?: string;
 required?: boolean;
 control: Control<ShippingFormData>;
 name: Path<ShippingFormData>;
 rules?: RegisterOptions<ShippingFormData>;
}

const SelectField: React.FC<SelectFieldProps> = ({
 label,
 id,
 options,
 autoComplete,
 error,
 required = false,
 control,
 name,
 rules,
}) => (
 <div>
 <FieldLabel variant="caps" htmlFor={id}>
 {label}
 {required && <span className="text-red-500 ml-0.5">*</span>}
 </FieldLabel>
 <Controller
 control={control}
 name={name}
 rules={rules}
 render={({ field }) => (
 <OptionSelect
 id={id}
 name={field.name}
 autoComplete={autoComplete}
 required={required}
 invalid={!!error}
 aria-describedby={error ? `${id}-error` : undefined}
 wrapperClassName="w-full"
 className={
 error
 ? 'border-red-400 focus:ring-red-400/40'
 : 'border-stone-300 dark:border-stone-600 '
 }
 value={typeof field.value === 'string' ? field.value : ''}
 onValueChange={field.onChange}
 options={[
 { value: '', label: 'Selectează...' },
 ...options.map((opt) => ({ value: opt, label: opt })),
 ]}
 />
 )}
 />
 {error && <FieldError id={`${id}-error`} className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</FieldError>}
 </div>
);

const EMPTY_DEFAULTS: ShippingFormData = {
 email: '',
 phone: '',
 firstName: '',
 lastName: '',
 password: '',
 shippingAddress: {
 street: '',
 city: '',
 county: '',
 postalCode: '',
 country: 'România',
 },
 billingAddress: {
 street: '',
 city: '',
 county: '',
 postalCode: '',
 country: 'România',
 },
 sameAsShipping: true,
 newsletter: false,
 acceptPolicy: false,
 createAccount: false,
};

const sameAddress = (a: Address, b: Address): boolean =>
 a.street === b.street &&
 a.city === b.city &&
 a.county === b.county &&
 a.postalCode === b.postalCode &&
 a.country === b.country;

export const Shipping: React.FC = () => {
 const { t, i18n } = useTranslation();
 const language = i18n.resolvedLanguage?.split('-')[0] ?? i18n.language?.split('-')[0];
 const shippingRateNotice = {
 ro: { rate: 'Transport', free: 'Transport gratuit pentru comenzi peste' },
 en: { rate: 'Shipping', free: 'Free shipping on orders over' },
 de: { rate: 'Versand', free: 'Kostenloser Versand ab' },
 }[language === 'en' || language === 'de' ? language : 'ro'];
 const countryCorrection = t('shipping.romaniaOnlyCorrection', {
 defaultValue: {
 ro: 'Livrăm doar în România. Corectează țara adresei salvate pentru a continua.',
 en: 'Delivery is available only in Romania. Correct the country of your saved shipping address to continue.',
 de: 'Die Lieferung ist nur innerhalb Rumäniens möglich. Korrigiere das Land der gespeicherten Lieferadresse, um fortzufahren.',
 }[language === 'en' || language === 'de' ? language : 'ro'],
 });
 const navigate = useNavigate();
 const { setShippingData, shippingData } = useShipping();
 const { state: cartState, hasUnavailableItems } = useCart();
 const { customer, isLoading: isProfileLoading } = useCustomerProfile();
 const { settings: shippingSettings } = useShippingSettings();
 const { isSignedIn } = useAuth();
 const { user, isLoaded: isUserLoaded } = useUser();
 const { signUp, isLoaded: isSignUpLoaded, setActive } = useSignUp();
 const { signIn, isLoaded: isSignInLoaded } = useSignIn();
 const upsertCustomerFromShipping = useMutation(api.customers.upsertFromShipping);
 const checkEmailAccount = useMutation(api.customers.checkEmailAccount);
 const hasPreFilled = useRef(false);
 const accountLookupCache = useRef(new Map<string, boolean>());

 const [submitting, setSubmitting] = useState(false);
 const [sendingCode, setSendingCode] = useState(false);
 const [showVerification, setShowVerification] = useState(false);
 const [verificationMode, setVerificationMode] = useState<'signUp' | 'signIn'>('signUp');
 const [verificationCode, setVerificationCode] = useState('');
 const [verificationError, setVerificationError] = useState('');
 const [pendingFormData, setPendingFormData] = useState<ShippingFormData | null>(null);
 const [accountEmail, setAccountEmail] = useState<string | null>(null);

 const {
 register,
 handleSubmit,
 watch,
 reset,
 control,
 setValue,
 clearErrors,
 setError,
 trigger,
 getValues,
 formState: { errors, isDirty },
 } = useForm<ShippingFormData>({
 defaultValues: shippingData ?? EMPTY_DEFAULTS,
 });

 // Pre-fill the form for a signed-in account once its profile resolution
 // finishes. Saved shippingData wins only when it belongs to this account;
 // guest-era data (another person, another session) is overridden.
 useEffect(() => {
 if (
 !isSignedIn ||
 hasPreFilled.current ||
 isProfileLoading ||
 !isUserLoaded ||
 isDirty
 ) {
 return;
 }
 hasPreFilled.current = true;

 const accountEmail = user?.primaryEmailAddress?.emailAddress ?? '';
 const belongsToAccount =
 !accountEmail ||
 (shippingData?.email ?? '').toLowerCase() === accountEmail.toLowerCase();
 if (shippingData && belongsToAccount) {
 return;
 }

 if (customer) {
 reset({
 email: customer.email,
 phone: customer.phone ?? '',
 firstName: customer.firstName,
 lastName: customer.lastName,
 password: '',
 shippingAddress: customer.shippingAddress,
 billingAddress: customer.billingAddress,
 sameAsShipping: sameAddress(customer.billingAddress, customer.shippingAddress),
 newsletter: customer.newsletter,
 acceptPolicy: false,
 createAccount: false,
 });
 return;
 }

 reset({
 ...EMPTY_DEFAULTS,
 email: accountEmail,
 firstName: user?.firstName ?? '',
 lastName: user?.lastName ?? '',
 });
 }, [
 customer,
 isProfileLoading,
 isSignedIn,
 isDirty,
 isUserLoaded,
 shippingData,
 user,
 reset,
 ]);

 const emailValue = watch('email');
 const sameAsShipping = watch('sameAsShipping');
 const createAccount = watch('createAccount');
 const shippingCounty = watch('shippingAddress.county');
 const billingCounty = watch('billingAddress.county');
 const shippingCountry = watch('shippingAddress.country');
 const billingCountry = watch('billingAddress.country');

 const isRomaniaShipping = shippingCountry === 'România';
 const isRomaniaBilling = billingCountry === 'România';

 const shippingLocalities = isRomaniaShipping
 ? LOCALITATI_BY_JUDET[shippingCounty] ?? []
 : [];
 const billingLocalities = isRomaniaBilling
 ? LOCALITATI_BY_JUDET[billingCounty] ?? []
 : [];

 // Fix: clear billing errors & reset billing fields when sameAsShipping is toggled on
 useEffect(() => {
 if (sameAsShipping) {
 clearErrors('billingAddress');
 }
 }, [sameAsShipping, clearErrors]);

 if (cartState.items.length === 0) {
 return (
 <div className="max-w-6xl mx-auto px-6 lg:px-8 py-16 text-center">
 <h2 className="font-serif text-2xl font-medium text-foreground mb-2">Coșul tău este gol</h2>
 <p className="text-muted-foreground text-sm mb-8">Adaugă produse înainte de a continua.</p>
 <Button
 variant="outline"
 onClick={() => navigate('/products')}
 className="h-auto rounded-md border-stone-900 dark:border-stone-400 px-8 py-2.5 text-sm font-medium text-foreground transition-all duration-200 hover:bg-stone-900 hover:text-white dark:hover:bg-stone-50 dark:hover:text-stone-900"
 >
 Înapoi la produse
 </Button>
 </div>
 );
 }

 const prepareFormData = (data: ShippingFormData): ShippingFormData => {
 const normalizedData: ShippingFormData = {
 ...data,
 email: data.email.trim().toLowerCase(),
 phone: data.phone.trim(),
 firstName: data.firstName.trim(),
 lastName: data.lastName.trim(),
 };

 if (!normalizedData.sameAsShipping) {
 return normalizedData;
 }

 return {
 ...normalizedData,
 billingAddress: { ...normalizedData.shippingAddress },
 };
 };

 // True = the email owns a Clerk-linked customer; null = lookup failed, so
 // fall back to today's behavior (the backend still blocks at checkout).
 const lookupAccount = async (email: string): Promise<boolean | null> => {
 const normalized = email.trim().toLowerCase();
 if (!normalized) return false;
 const cached = accountLookupCache.current.get(normalized);
 if (cached !== undefined) return cached;
 try {
 const result = await checkEmailAccount({ email: normalized });
 accountLookupCache.current.set(normalized, result.hasAccount);
 return result.hasAccount;
 } catch (error) {
 console.error('Email account lookup failed:', error);
 return null;
 }
 };

 const flagAccountEmail = (email: string) => {
 setAccountEmail(email.trim().toLowerCase());
 setError('email', {
 type: 'account',
 message: 'Emailul aparține unui cont. Autentifică-te sau verifică cu cod.',
 });
 };

 const checkEmailOnBlur = async () => {
 const isValid = await trigger('email');
 if (!isValid) return;
 if (isSignedIn) return;
 const value = getValues('email');
 if (!EMAIL_PATTERN.test(value.trim())) return;
 const hasAccount = await lookupAccount(value);
 if (hasAccount) {
 flagAccountEmail(value);
 }
 };

 const persistCustomerFromShipping = async (
 data: ShippingFormData
 ) => {
 try {
 await upsertCustomerFromShipping({
 email: data.email,
 phone: data.phone,
 firstName: data.firstName,
 lastName: data.lastName,
 shippingAddress: data.shippingAddress,
 billingAddress: data.billingAddress,
 newsletter: data.newsletter,
 });
 } catch (error) {
 console.error('Failed to persist customer profile from shipping form:', error);
 }
 };

 const proceedToCheckout = (data: ShippingFormData) => {
 const payload = prepareFormData(data);

 setShippingData({ ...payload, password: undefined });
 trackAnalytics('form_submitted', { form_name: 'shipping', surface: 'shipping' });
 navigate('/checkout');
 };

 const handleCreateAccount = async (data: ShippingFormData) => {
 if (!isSignUpLoaded || !signUp) {
 setError('email', {
 message: 'Serviciul de conturi nu este încă pregătit. Reîncearcă în câteva secunde.',
 });
 return;
 }

 if (!data.password) {
 setError('password', {
 message: 'Parola este obligatorie pentru crearea contului.',
 });
 return;
 }

 try {
 await signUp.create({
 emailAddress: data.email,
 password: data.password,
 firstName: data.firstName,
 lastName: data.lastName,
 });

 await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
 setPendingFormData(data);
 setVerificationMode('signUp');
 setVerificationCode('');
 setVerificationError('');
 setShowVerification(true);
 } catch (error: unknown) {
 const clerkError = error as {
 errors?: Array<{ code?: string; message?: string }>;
 };
 const firstError = clerkError.errors?.[0];

 if (firstError?.code === 'form_identifier_exists') {
 flagAccountEmail(data.email);
 } else {
 setError('email', {
 message:
 firstError?.message ??
 'Nu am putut crea contul acum. Încearcă din nou sau continuă fără cont.',
 });
 }
 }
 };

 const handleSendCode = async () => {
 if (isSignedIn || accountEmail === null) return;
 if (!isSignInLoaded || !signIn) {
 setError('email', {
 message: 'Serviciul de conturi nu este încă pregătit. Reîncearcă în câteva secunde.',
 });
 return;
 }

 setSendingCode(true);
 try {
 const attempt = await signIn.create({ identifier: accountEmail });
 const emailCodeFactor = attempt.supportedFirstFactors?.find(
 (factor) => factor.strategy === 'email_code',
 );
 const emailAddressId =
 emailCodeFactor && 'emailAddressId' in emailCodeFactor
 ? emailCodeFactor.emailAddressId
 : undefined;
 if (!emailAddressId) {
 setError('email', {
 type: 'account',
 message:
 'Autentificarea cu cod nu este disponibilă. Conectează-te cu parola din pagina de autentificare.',
 });
 return;
 }

 await signIn.prepareFirstFactor({
 strategy: 'email_code',
 emailAddressId,
 });
 setPendingFormData(prepareFormData(getValues()));
 setVerificationMode('signIn');
 setVerificationCode('');
 setVerificationError('');
 setShowVerification(true);
 } catch (error: unknown) {
 const clerkError = error as {
 errors?: Array<{ code?: string; message?: string; longMessage?: string }>;
 };
 setError('email', {
 type: 'account',
 message:
 clerkError.errors?.[0]?.longMessage ??
 clerkError.errors?.[0]?.message ??
 'Nu am putut trimite codul. Încearcă din nou.',
 });
 } finally {
 setSendingCode(false);
 }
 };

 const handleVerifyCode = async () => {
 if (!pendingFormData) {
 return;
 }
 if (verificationMode === 'signUp' && (!isSignUpLoaded || !signUp)) {
 return;
 }
 if (verificationMode === 'signIn' && (!isSignInLoaded || !signIn)) {
 return;
 }

 setSubmitting(true);
 setVerificationError('');

 try {
 if (verificationMode === 'signIn' && signIn) {
 const result = await signIn.attemptFirstFactor({
 strategy: 'email_code',
 code: verificationCode.trim(),
 });

 if (result.status !== 'complete' || !result.createdSessionId) {
 setVerificationError('Verificarea nu a fost finalizată. Încearcă din nou.');
 return;
 }
 if (!setActive) {
 throw new Error('Sesiunea nu a putut fi activată. Conectează-te pentru a continua.');
 }
 await setActive({ session: result.createdSessionId });
 setShowVerification(false);
 proceedToCheckout(pendingFormData);
 return;
 }

 if (!signUp) {
 return;
 }
 const result = await signUp.attemptEmailAddressVerification({
 code: verificationCode.trim(),
 });

 if (result.status !== 'complete') {
 const detail = result.missingFields?.length
 ? `Lipsesc câmpuri: ${result.missingFields.join(', ')}`
 : 'Verificarea nu a fost finalizată. Încearcă din nou.';
 setVerificationError(detail);
 return;
 }

 const newSessionId = result.createdSessionId;

 if (!newSessionId) {
 throw new Error('Contul nu are o sesiune activa. Conecteaza-te pentru a continua.');
 }
 await setActive({ session: newSessionId });

 // Verified signup only: identify the new Clerk subject, then record completion.
 const createdUserId = (result as { createdUserId?: unknown }).createdUserId;
 if (typeof createdUserId === 'string' && createdUserId) {
 identifyAnalytics(createdUserId);
 }
 trackAnalytics('signup_completed', { method: 'clerk', surface: 'shipping' });

 // Checkout persists the customer after Convex has authenticated the new Clerk session.
 setShowVerification(false);
 proceedToCheckout(pendingFormData);
 } catch (error: unknown) {
 console.error('Verification error:', JSON.stringify(error, null, 2), error);
 const clerkError = error as {
 errors?: Array<{ code?: string; message?: string; longMessage?: string }>;
 };
 const msg =
 clerkError.errors?.[0]?.longMessage ??
 clerkError.errors?.[0]?.message ??
 (error instanceof Error ? error.message : 'Cod invalid. Încearcă din nou.');
 setVerificationError(msg);
 } finally {
 setSubmitting(false);
 }
 };

 const onSubmit = async (data: ShippingFormData) => {
 setSubmitting(true);
 const preparedData = prepareFormData(data);

 try {
 if (!isSignedIn) {
 const hasAccount = await lookupAccount(preparedData.email);
 if (hasAccount) {
 flagAccountEmail(preparedData.email);
 return;
 }
 }

 if (preparedData.createAccount && !isSignedIn) {
 await handleCreateAccount(preparedData);
 return;
 }

 await persistCustomerFromShipping(preparedData);
 proceedToCheckout(preparedData);
 } catch (error) {
 console.error('Shipping form submission error:', error);
 } finally {
 setSubmitting(false);
 }
 };

 if (showVerification) {
 return (
 <div className="max-w-md mx-auto px-6 py-16">
 <Card className="rounded-lg border-border p-8 shadow-none">
 <h2 className="font-serif text-xl font-medium text-foreground mb-2">Verifică adresa de email</h2>
 <p className="text-sm text-muted-foreground mb-6">
 Am trimis un cod de verificare la <strong>{pendingFormData?.email}</strong>.
 {verificationMode === 'signIn'
 ? ' Introdu codul pentru a te autentifica și a continua comanda.'
 : ' Introdu codul pentru a crea contul și a continua.'}
 </p>

 <Input
 aria-label="Cod de verificare email"
 autoComplete="one-time-code"
 aria-invalid={verificationError ? true : undefined}
 aria-describedby={verificationError ? 'verificationCode-error' : undefined}
 type="text"
 inputMode="numeric"
 maxLength={6}
 value={verificationCode}
 onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, ''))}
 placeholder="000000"
 className="h-auto w-full rounded-md border-stone-300 dark:border-stone-600 px-4 py-3 text-center font-mono text-2xl tracking-[0.5em] transition-all duration-200 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
 />

 {verificationError && <p id="verificationCode-error" className="mt-2 text-sm text-red-600 dark:text-red-400 ">{verificationError}</p>}

 <Button
 type="button"
 onClick={handleVerifyCode}
 disabled={verificationCode.length < 6 || submitting}
 className="mt-6 h-auto w-full rounded-md bg-stone-900 py-3 text-sm font-medium tracking-wide text-white transition-all duration-200 hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-white disabled:opacity-50"
 >
 {submitting ? 'Se verifică...' : 'Verifică și continuă'}
 </Button>

 <Button
 type="button"
 variant="ghost"
 onClick={() => {
 setShowVerification(false);
 setVerificationMode('signUp');
 setVerificationCode('');
 setVerificationError('');
 setPendingFormData(null);
 }}
 className="mt-3 h-auto w-full p-0 text-sm text-muted-foreground transition-colors hover:bg-transparent hover:text-stone-700 dark:hover:text-stone-300"
 >
 Înapoi la formular
 </Button>
 </Card>
 </div>
 );
 }

 return (
 <div className="max-w-3xl mx-auto px-6 lg:px-8 py-12 lg:py-16">
 <h1 className="font-serif text-3xl font-medium text-foreground mb-2">Informații de livrare</h1>
 <p className="text-muted-foreground text-sm mb-10">
 Completează datele de mai jos pentru a continua comanda.
 </p>

 <CartStockNotice />

 {!isSignedIn && (
 <div className="text-sm text-muted-foreground mb-6">
 <Link to="/login" className="text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-400 font-medium underline">
 Ai deja cont? Conectează-te
 </Link>
 </div>
 )}

 <form onSubmit={handleSubmit(onSubmit)} className="space-y-8" noValidate>
 {/* Contact */}
 <section>
 <h2 className="font-serif text-lg font-medium text-foreground mb-5 pb-2 border-b border-border">
 Contact
 </h2>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 <div>
 <InputField
 label="Email"
 id="email"
 type="email"
 autoComplete="email"
 placeholder="adresa@exemplu.ro"
 error={errors.email?.message}
 hint={isSignedIn ? 'Emailul contului tău; profilul se salvează pe acesta.' : undefined}
 readOnly={isSignedIn}
 required
 registration={register('email', {
 required: 'Adresa de email este obligatorie',
 pattern: {
 value: EMAIL_PATTERN,
 message: 'Adresa de email nu este validă',
 },
 onChange: () => {
 if (errors.email?.type === 'account') {
 clearErrors('email');
 }
 setAccountEmail(null);
 },
 onBlur: () => {
 void checkEmailOnBlur();
 },
 })}
 />
 {!isSignedIn && accountEmail !== null && emailValue.trim().toLowerCase() === accountEmail && (
 <Button
 type="button"
 variant="outline"
 onClick={handleSendCode}
 disabled={sendingCode}
 className="mt-2 h-auto w-full rounded-md border-stone-900 px-4 py-2 text-sm font-medium text-foreground transition-all duration-200 hover:bg-stone-900 hover:text-white dark:border-stone-400 dark:hover:bg-stone-50 dark:hover:text-stone-900 disabled:opacity-50"
 >
 {sendingCode ? 'Se trimite codul...' : 'Trimite cod'}
 </Button>
 )}
 </div>
 <InputField
 label="Telefon"
 id="phone"
 type="tel"
 autoComplete="tel"
 placeholder="+40 7xx xxx xxx"
 error={errors.phone?.message}
 required
 registration={register('phone', {
 setValueAs: (value: string) => value.trim(),
 required: 'Numărul de telefon este obligatoriu',
 pattern: {
 value: /^\+?[0-9\s\-()]{7,20}$/,
 message: 'Numărul de telefon nu este valid',
 },
 })}
 />
 </div>
 </section>

 {/* Name */}
 <section>
 <h2 className="font-serif text-lg font-medium text-foreground mb-5 pb-2 border-b border-border">
 Nume
 </h2>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 <InputField
 label="Prenume"
 id="firstName"
 autoComplete="given-name"
 placeholder="Prenume"
 error={errors.firstName?.message}
 required
 registration={register('firstName', {
 required: 'Prenumele este obligatoriu',
 minLength: { value: 2, message: 'Minim 2 caractere' },
 })}
 />
 <InputField
 label="Nume"
 id="lastName"
 autoComplete="family-name"
 placeholder="Nume"
 error={errors.lastName?.message}
 required
 registration={register('lastName', {
 required: 'Numele este obligatoriu',
 minLength: { value: 2, message: 'Minim 2 caractere' },
 })}
 />
 </div>
 </section>

 {/* Shipping Address */}
 <section>
 <h2 className="font-serif text-lg font-medium text-foreground mb-5 pb-2 border-b border-border">
 Adresă de livrare
 </h2>
 <div className="space-y-4">
 <SelectField
 label="Țară"
 id="shippingCountry"
 autoComplete="shipping country-name"
 options={['România']}
 error={errors.shippingAddress?.country?.message}
 required
 control={control}
 name="shippingAddress.country"
 rules={{
 required: 'Țara este obligatorie',
 validate: (value) => value === 'România' || countryCorrection,
 onChange: () => {
 setValue('shippingAddress.county', '');
 setValue('shippingAddress.city', '');
 },
 }}
 />
 <p className="text-sm text-stone-600 dark:text-stone-300" role="status">
 {`${t('shipping.flatRate', { defaultValue: shippingRateNotice.rate })}: ${(shippingSettings.flatRateCents / 100).toFixed(2)} RON` +
 (shippingSettings.freeShippingThresholdCents !== undefined
 ? ` · ${t('shipping.freeOver', { defaultValue: shippingRateNotice.free })} ${(shippingSettings.freeShippingThresholdCents / 100).toFixed(2)} RON`
 : '')}
 </p>
 {shippingCountry !== 'România' && (
 <p className="text-sm text-red-600 dark:text-red-400">{countryCorrection}</p>
 )}
 <InputField
 label="Stradă"
 id="shippingStreet"
 autoComplete="shipping street-address"
 placeholder="Stradă și număr"
 error={errors.shippingAddress?.street?.message}
 required
 registration={register('shippingAddress.street', {
 required: 'Strada este obligatorie',
 })}
 />
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 {isRomaniaShipping ? (
 <Controller
 name="shippingAddress.county"
 control={control}
 rules={{ required: 'Județul este obligatoriu' }}
 render={({ field }) => (
 <SearchableSelect
 label="Județ / Sector"
 id="shippingCounty"
 options={JUDETE}
 value={field.value}
 required
 onChange={(val) => {
 setValue('shippingAddress.county', val, {
 shouldDirty: true,
 shouldTouch: true,
 shouldValidate: true,
 });
 setValue('shippingAddress.city', '', {
 shouldDirty: true,
 shouldTouch: true,
 shouldValidate: true,
 });
 clearErrors('shippingAddress.county');
 clearErrors('shippingAddress.city');
 }}
 onBlur={field.onBlur}
 error={errors.shippingAddress?.county?.message}
 placeholder="Caută județ..."
 />
 )}
 />
 ) : (
 <InputField
 label="Județ / Sector"
 id="shippingCounty"
 autoComplete="shipping address-level1"
 placeholder="Județ / Regiune"
 error={errors.shippingAddress?.county?.message}
 required
 registration={register('shippingAddress.county', {
 required: 'Județul este obligatoriu',
 })}
 />
 )}
 {isRomaniaShipping && shippingCounty ? (
 <Controller
 name="shippingAddress.city"
 control={control}
 rules={{ required: 'Orașul este obligatoriu' }}
 render={({ field }) => (
 <SearchableSelect
 label="Oraș / Localitate"
 id="shippingCity"
 options={shippingLocalities}
 value={field.value}
 required
 onChange={(val) => {
 setValue('shippingAddress.city', val, {
 shouldDirty: true,
 shouldTouch: true,
 shouldValidate: true,
 });
 clearErrors('shippingAddress.city');
 }}
 onBlur={field.onBlur}
 error={errors.shippingAddress?.city?.message}
 placeholder="Caută localitate..."
 />
 )}
 />
 ) : (
 <InputField
 label="Oraș"
 id="shippingCity"
 autoComplete="shipping address-level2"
 placeholder="Oraș"
 error={errors.shippingAddress?.city?.message}
 required
 registration={register('shippingAddress.city', {
 required: 'Orașul este obligatoriu',
 })}
 />
 )}
 </div>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 <InputField
 label="Cod poștal"
 id="shippingPostalCode"
 autoComplete="shipping postal-code"
 placeholder="Cod poștal"
 error={errors.shippingAddress?.postalCode?.message}
 registration={register('shippingAddress.postalCode', {
 validate: (val) => {
 if (!val) return true;
 if (!isRomaniaShipping) return true;
 return /^\d{6}$/.test(val) || 'Codul poștal trebuie să aibă 6 cifre';
 },
 })}
 />
 </div>
 </div>
 </section>

 {/* Billing Address */}
 <section>
 <h2 className="font-serif text-lg font-medium text-foreground mb-5 pb-2 border-b border-border">
 Adresă de facturare
 </h2>
 <Controller
 name="sameAsShipping"
 control={control}
 render={({ field }) => (
 <label htmlFor="sameAsShipping" className="mb-4 flex cursor-pointer items-center gap-2">
 <Checkbox
 id="sameAsShipping"
 checked={field.value}
 onCheckedChange={field.onChange}
 onBlur={field.onBlur}
 ref={field.ref}
 className="size-4"
 />
 <span className="text-sm text-stone-700 dark:text-stone-300 ">
 Aceeași cu adresa de livrare
 </span>
 </label>
 )}
 />

 {!sameAsShipping && (
 <div className="space-y-4">
 <SelectField
 label="Țară"
 id="billingCountry"
 autoComplete="billing country-name"
 options={COUNTRIES}
 error={errors.billingAddress?.country?.message}
 required
 control={control}
 name="billingAddress.country"
 rules={{
 required: !sameAsShipping ? 'Țara este obligatorie' : false,
 onChange: () => {
 setValue('billingAddress.county', '');
 setValue('billingAddress.city', '');
 },
 }}
 />
 <InputField
 label="Stradă"
 id="billingStreet"
 autoComplete="billing street-address"
 placeholder="Stradă și număr"
 error={errors.billingAddress?.street?.message}
 required
 registration={register('billingAddress.street', {
 required: !sameAsShipping ? 'Strada este obligatorie' : false,
 })}
 />
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 {isRomaniaBilling ? (
 <Controller
 name="billingAddress.county"
 control={control}
 rules={{ required: !sameAsShipping ? 'Județul este obligatoriu' : false }}
 render={({ field }) => (
 <SearchableSelect
 label="Județ / Sector"
 id="billingCounty"
 options={JUDETE}
 value={field.value}
 required
 onChange={(val) => {
 setValue('billingAddress.county', val, {
 shouldDirty: true,
 shouldTouch: true,
 shouldValidate: true,
 });
 setValue('billingAddress.city', '', {
 shouldDirty: true,
 shouldTouch: true,
 shouldValidate: true,
 });
 clearErrors('billingAddress.county');
 clearErrors('billingAddress.city');
 }}
 onBlur={field.onBlur}
 error={errors.billingAddress?.county?.message}
 placeholder="Caută județ..."
 />
 )}
 />
 ) : (
 <InputField
 label="Județ / Sector"
 id="billingCounty"
 autoComplete="billing address-level1"
 placeholder="Județ / Regiune"
 error={errors.billingAddress?.county?.message}
 required
 registration={register('billingAddress.county', {
 required: !sameAsShipping ? 'Județul este obligatoriu' : false,
 })}
 />
 )}
 {isRomaniaBilling && billingCounty ? (
 <Controller
 name="billingAddress.city"
 control={control}
 rules={{ required: !sameAsShipping ? 'Orașul este obligatoriu' : false }}
 render={({ field }) => (
 <SearchableSelect
 label="Oraș / Localitate"
 id="billingCity"
 options={billingLocalities}
 value={field.value}
 required
 onChange={(val) => {
 setValue('billingAddress.city', val, {
 shouldDirty: true,
 shouldTouch: true,
 shouldValidate: true,
 });
 clearErrors('billingAddress.city');
 }}
 onBlur={field.onBlur}
 error={errors.billingAddress?.city?.message}
 placeholder="Caută localitate..."
 />
 )}
 />
 ) : (
 <InputField
 label="Oraș"
 id="billingCity"
 autoComplete="billing address-level2"
 placeholder="Oraș"
 error={errors.billingAddress?.city?.message}
 required
 registration={register('billingAddress.city', {
 required: !sameAsShipping ? 'Orașul este obligatoriu' : false,
 })}
 />
 )}
 </div>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 <InputField
 label="Cod poștal"
 id="billingPostalCode"
 autoComplete="billing postal-code"
 placeholder="Cod poștal"
 error={errors.billingAddress?.postalCode?.message}
 registration={register('billingAddress.postalCode', {
 validate: (val) => {
 if (!val) return true;
 if (!isRomaniaBilling) return true;
 return /^\d{6}$/.test(val) || 'Codul poștal trebuie să aibă 6 cifre';
 },
 })}
 />
 </div>
 </div>
 )}
 </section>

 {/* Options */}
 <section>
 <h2 className="font-serif text-lg font-medium text-foreground mb-5 pb-2 border-b border-border">
 Opțiuni
 </h2>
 <div className="space-y-3">
 {/* Newsletter */}
 <Controller
 name="newsletter"
 control={control}
 render={({ field }) => (
 <label htmlFor="newsletter" className="flex cursor-pointer items-start gap-3">
 <Checkbox
 id="newsletter"
 checked={field.value}
 onCheckedChange={field.onChange}
 onBlur={field.onBlur}
 ref={field.ref}
 className="mt-0.5 size-4"
 />
 <span className="text-sm text-stone-700 dark:text-stone-300 ">
 Doresc să primesc newsletter-ul cu noutăți și oferte speciale
 </span>
 </label>
 )}
 />

 {/* Accept Policy */}
 <Controller
 name="acceptPolicy"
 control={control}
 rules={{ required: 'Trebuie să accepți politica de confidențialitate' }}
 render={({ field }) => (
 <label htmlFor="acceptPolicy" className="flex cursor-pointer items-start gap-3">
 <Checkbox
 id="acceptPolicy"
 checked={field.value}
 onCheckedChange={field.onChange}
 onBlur={field.onBlur}
 ref={field.ref}
 aria-invalid={errors.acceptPolicy ? true : undefined}
 aria-describedby={errors.acceptPolicy ? 'acceptPolicy-error' : undefined}
 className="mt-0.5 size-4"
 />
 <span className="text-sm text-stone-700 dark:text-stone-300 ">
 Am citit și accept{' '}
 <Link
 to="/privacy-policy"
 target="_blank"
 className="text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-400 underline"
 >
 Politica de Confidențialitate
 </Link>
 . Sunt de acord cu prelucrarea datelor personale pentru procesarea comenzii
 în conformitate cu GDPR.
 <span className="text-red-500 ml-0.5">*</span>
 </span>
 </label>
 )}
 />
 {errors.acceptPolicy && (
 <p id="acceptPolicy-error" className="text-xs text-red-600 dark:text-red-400 ml-7">{errors.acceptPolicy.message}</p>
 )}

 {/* Create Account */}
 {!isSignedIn && (
 <>
 <Controller
 name="createAccount"
 control={control}
 render={({ field }) => (
 <label htmlFor="createAccount" className="flex cursor-pointer items-start gap-3">
 <Checkbox
 id="createAccount"
 checked={field.value}
 onCheckedChange={field.onChange}
 onBlur={field.onBlur}
 ref={field.ref}
 className="mt-0.5 size-4"
 />
 <span className="text-sm text-stone-700 dark:text-stone-300 ">
 Doresc să îmi creez un cont pentru comenzi viitoare
 </span>
 </label>
 )}
 />

 {/* Password field - shown only when createAccount is checked */}
 {createAccount && (
 <div className="ml-7 mt-2">
 <InputField
 label="Parolă"
 id="password"
 type="password"
 autoComplete="new-password"
 placeholder="Minim 8 caractere"
 error={errors.password?.message}
 required
 registration={register('password', {
 required: createAccount ? 'Parola este obligatorie pentru crearea contului' : false,
 minLength: createAccount ? { value: 8, message: 'Parola trebuie să aibă minim 8 caractere' } : undefined,
 })}
 />
 </div>
 )}
 </>
 )}
 </div>
 </section>

 {/* Submit */}
 <div id="clerk-captcha" />
 <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-4 border-t border-border">
 <Button
 type="button"
 variant="ghost"
 onClick={() => navigate('/cart')}
 className="h-auto p-0 text-sm text-muted-foreground transition-colors hover:bg-transparent hover:text-stone-700 dark:hover:text-stone-300"
 >
 ← Înapoi la coș
 </Button>
 <div className="flex w-full flex-col items-end gap-2 md:w-auto">
 <Button
 type="submit"
 disabled={submitting || hasUnavailableItems}
 aria-describedby={hasUnavailableItems ? 'cart-unavailable-helper' : undefined}
 className="h-auto w-full rounded-md bg-stone-900 px-10 py-3 text-sm font-medium tracking-wide text-white transition-all duration-200 hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-white disabled:opacity-50 md:w-auto"
 >
 {submitting ? 'Se procesează...' : 'Continuă spre plată'}
 </Button>
 {hasUnavailableItems && (
 <p id="cart-unavailable-helper" className="text-sm text-amber-800 dark:text-amber-300">
 {t('cart.removeUnavailable')}
 </p>
 )}
 </div>
 </div>
 </form>
 </div>
 );
};

export default Shipping;
