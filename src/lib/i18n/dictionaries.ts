import type { UserLocale } from "@/lib/user-locale";

export type Messages = {
  nav: {
    home: string;
    discover: string;
    publish: string;
    sellVideo: string;
    messages: string;
    cart: string;
    profile: string;
    wallet: string;
    /** Onglet d'accueil d'un partenaire de livraison. */
    company: string;
    notifications: string;
  };
  auth: {
    login: string;
    register: string;
    loginTitle: string;
    loginHint: string;
    email: string;
    emailOptional: string;
    emailInvalid: string;
    identifier: string;
    phone: string;
    phoneInvalid: string;
    phoneTaken: string;
    password: string;
    name: string;
    nameInvalid: string;
    submit: string;
    submitting: string;
    noAccount: string;
    createAccount: string;
    welcome: string;
    failed: string;
    registerTitle: string;
    registerHint: string;
    registerSubmit: string;
    registerSubmitting: string;
    hasAccount: string;
    welcomeTitle: string;
    welcomeLead: string;
    welcomeCta: string;
    welcomeContinue: string;
    welcomePhoneNote: string;
    registerFailed: string;
    accountDisabled: string;
    forgotLink: string;
    forgotTitle: string;
    forgotHint: string;
    forgotOtpHint: string;
    sendOtp: string;
    sendingOtp: string;
    otpSent: string;
    otpCode: string;
    otpInvalid: string;
    otpExpired: string;
    otpValidFor: string;
    newPassword: string;
    confirmPassword: string;
    passwordMismatch: string;
    resetPassword: string;
    resetting: string;
    resendOtp: string;
    changeIdentifier: string;
    resetDone: string;
    resetRequestFailed: string;
    resetConfirmFailed: string;
    phoneTakenHelp: string;
    goForgotPassword: string;
    birthDate: string;
    birthDateHint: string;
    birthDateInvalid: string;
    birthDateTitle: string;
    birthDateText: string;
    birthDateSave: string;
    birthDateSaving: string;
    birthDateFailed: string;
    ageTooYoung: string;
    deleteMyData: string;
    signOut: string;
    viaPhoneHint: string;
    viaEmailHint: string;
    continueGoogle: string;
    continueFacebook: string;
    continueTiktok: string;
    socialHint: string;
    termsAcceptPrefix: string;
    termsShort: string;
    termsRead: string;
    termsRequired: string;
    termsSheetTitle: string;
    termsTabTerms: string;
    termsTabPrivacy: string;
    termsVersion: string;
    termsFrenchOnly: string;
    termsAccept: string;
    termsAccepted: string;
    termsLoadFailed: string;
    termsSocialNotice: string;
    termsPrivacyLink: string;
    termsFirstTitle: string;
    termsUpdateTitle: string;
    termsFirstText: string;
    termsUpdateText: string;
    termsReadAction: string;
    termsAcceptNow: string;
    termsAccepting: string;
    termsOutdated: string;
    termsAcceptFailed: string;
    socialNotLinked: string;
    socialUnavailable: string;
    socialFailed: string;
    or: string;
    countrySearch: string;
    closeList: string;
    noCountry: string;
    chooseCountry: string;
    phoneDigits: string;
    phoneTooShort: string;
    withZero: string;
    withoutZero: string;
    emailPlaceholder: string;
    passwordRequired: string;
    showPassword: string;
    hidePassword: string;
    loginWelcome: string;
    termsNetworkNotice: string;
    phoneNumber: string;
    contactRequired: string;
    contactHint: string;
    contactHintEmailOnly: string;
    registerHeading: string;
    registerLead: string;
    namePlaceholder: string;
    passwordMinPlaceholder: string;
    passwordShort: string;
    pwTooShort: string;
    pwWeak: string;
    pwFair: string;
    pwGood: string;
    pwStrong: string;
    pwTip: string;
    pwTipCase: string;
    pwTipDigit: string;
    pwTipSymbol: string;
  };
  media: {
    nsfwRejected: string;
    moderationUnavailable: string;
  };
  settings: {
    appearance: string;
    appearanceHint: string;
    languageAndTheme: string;
    language: string;
    languageHint: string;
    theme: string;
    themeHint: string;
    themeLight: string;
    themeDark: string;
    languageUpdated: string;
    themeUpdated: string;
    logout: string;
    privacy: string;
    terms: string;
    deleteAccount: string;
    helpVendor: string;
    shiprewards: string;
  };
  hours: {
    title: string;
    hint: string;
    always: string;
    scheduled: string;
    start: string;
    end: string;
    days: string;
    closeAt: string;
    openDays: string;
    saved: string;
    saveFailed: string;
    shop: string;
    d0: string;
    d1: string;
    d2: string;
    d3: string;
    d4: string;
    d5: string;
    d6: string;
  };
  common: {
    back: string;
    close: string;
    loading: string;
    cancel: string;
    save: string;
    next: string;
    see: string;
    copyImpossible: string;
    kinshasa: string;
  };
  feed: {
    tabFollowing: string;
    tabForYou: string;
    tabWanted: string;
    loginToFollowTitle: string;
    loginToFollowHint: string;
    emptyFollowingTitle: string;
    emptyFollowingHint: string;
    exploreForYou: string;
    emptyForYouTitle: string;
    emptyForYouHint: string;
    moneyProtected: string;
    like: string;
    msg: string;
    comments: string;
    commentsTitle: string;
    commentPlaceholder: string;
    commentEmpty: string;
    commentFailed: string;
    commentSend: string;
    share: string;
    messageSeller: string;
    likeFailed: string;
    favAdd: string;
    favRemove: string;
    favFailed: string;
    conversationFailed: string;
    newListing: string;
    reviews: string;
  };
  discover: {
    searchPlaceholder: string;
    categoriesHeading: string;
    trendsHeading: string;
    featuredHeading: string;
    videoHeading: string;
    budgetHeading: string;
    resultsHeading: string;
    searchHeading: string;
    emptyResults: string;
    nearMe: string;
    challengeHeading: string;
    challengeMission: string;
    challengePulse: string;
    storiesHeading: string;
    storySponsored: string;
    storyClose: string;
    storyNext: string;
    storyAuto: string;
    storyPaused: string;
    storyHelp: string;
    storyHelpDesktop: string;
    storyNoticeTitle: string;
    storyNoticeText: string;
    storyNoticeOk: string;
    storyCtaProduct: string;
    storyCtaDiscover: string;
    storyCtaLink: string;
    storySoundOn: string;
    storySoundOff: string;
    storyOpen: string;
    storyBadge: string;
    challengeJoin: string;
    challengeJoinPlus: string;
    challengeJoined: string;
    participants: string;
    participantsOther: string;
    seeAll: string;
    featured: string;
    videoOfMoment: string;
    views: string;
    popularHeading: string;
    dealsHeading: string;
  };
  shop: {
    notFound: string;
    backToFeed: string;
    ref: string;
    productOne: string;
    productOther: string;
    contactUnpublished: string;
    seeAddress: string;
    copyLink: string;
    share: string;
    qr: string;
    qrHint: string;
    shareQr: string;
    verifiedTitle: string;
    unverifiedTitle: string;
    unverifiedWarn: string;
    topBadge: string;
    salesOne: string;
    salesOther: string;
    promoOne: string;
    promoOther: string;
    starsAria: string;
    verifiedShort: string;
    unverifiedShort: string;
    posterScan: string;
    posterBadgeVerified: string;
    posterBadge: string;
    posterPitch: string;
    posterStep1: string;
    posterStep2: string;
    posterStep3: string;
    posterSlogan: string;
    posterPrint: string;
    posterPdf: string;
    posterImage: string;
    posterHint: string;
    message: string;
    logo: string;
    logoHint: string;
    logoSaved: string;
    changeLogo: string;
    currency: string;
    currencyHint: string;
    linkCopied: string;
    coordinates: string;
    openInMaps: string;
    searchPlaceholder: string;
    filterAll: string;
    emptyTitle: string;
    emptyFilter: string;
    emptyNone: string;
    interestedIn: string;
    messageFailed: string;
    discoverShop: string;
    seeShop: string;
    seeMore: string;
    seeLess: string;
  };
  product: {
    payFromWallet: string;
    likes: string;
    comments: string;
    commentAria: string;
    color: string;
    size: string;
    sold: string;
    unavailable: string;
    addToCart: string;
    adding: string;
    added: string;
    statViews: string;
    statLikes: string;
    statReviews: string;
    statSold: string;
    inStock: string;
    outOfStock: string;
    stockLeftOne: string;
    stockLeftOther: string;
    soldProtectedOne: string;
    soldProtectedOther: string;
    protectedUntil: string;
    shopNews: string;
    seeAll: string;
    newBadge: string;
    payNow: string;
    processing: string;
    contactSeller: string;
    likeAria: string;
    messageAria: string;
    insufficientTitle: string;
    topUpCta: string;
    onShipShop: string;
    manageOwn: string;
    edit: string;
    archive: string;
    republish: string;
    delete: string;
    editTitle: string;
    save: string;
    cancel: string;
    archived: string;
    republished: string;
    deleted: string;
    updated: string;
    deleteConfirm: string;
    deleteBlocked: string;
  };
  buy: {
    cta: string;
    payPhone: string;
    loginTitle: string;
    loginHint: string;
    phoneRequired: string;
    gpsRequired: string;
    payFailed: string;
    buyOk: string;
    realVideo: string;
    needMore: string;
    topUpHint: string;
    heldLine: string;
    confirmUssd: string;
    topUpFailed: string;
    topUpOk: string;
    held: string;
    onTheWay: string;
    readyPickup: string;
    sellerPaid: string;
    receipt: string;
    receiptHint: string;
    firstSaleHint: string;
    zoomHint: string;
    zoomOpen: string;
    zoomClose: string;
    stock: string;
    addCart: string;
    viewProduct: string;
    chat: string;
    reserve: string;
    bagOnly: string;
    soldOut: string;
    reserved: string;
    reserveMessage: string;
    addedCart: string;
    keepScrolling: string;
    shopQr: string;
    qrUntilLast: string;
    pickItem: string;
    goCart: string;
    payUseCart: string;
    ownItem: string;
    managedItem: string;
    alreadyInCart: string;
  };
  cart: {
    title: string;
    guestHint: string;
    itemOne: string;
    itemOther: string;
    empty: string;
    discover: string;
    unavailable: string;
    confirmPurchase: string;
    cancelCart: string;
    payOnly: string;
    payWholeCart: string;
    payingOnly: string;
    removeAria: string;
    payWithDelivery: string;
    payAtShop: string;
    payItems: string;
    removeOwn: string;
    perShopQr: string;
    insufficient: string;
  };
  share: {
    aria: string;
    copyLink: string;
    moreApps: string;
    copied: string;
    copyFailed: string;
  };
  follow: {
    follow: string;
    following: string;
    subscribe: string;
    subscribed: string;
    failed: string;
  };
  categories: {
    Tech: string;
    Mode: string;
    Vêtements: string;
    Chaussures: string;
    "Sacs & bijoux": string;
    Aliment: string;
    Coiffure: string;
    Maison: string;
    Gaming: string;
    Beauté: string;
    Parfum: string;
    Savon: string;
    Lotion: string;
    Santé: string;
    Auto: string;
    Livres: string;
    Sport: string;
  };
  messages: {
    title: string;
    empty: string;
    emptyHint: string;
    urgent: string;
    writePlaceholder: string;
    ackPlaceholder: string;
    guestHint: string;
  };
  notifications: {
    title: string;
    empty: string;
    refresh: string;
    seeAll: string;
    hint: string;
    noPreview: string;
    tabMessages: string;
    tabComments: string;
    commentsEmpty: string;
    commentsHint: string;
    tabAlerts: string;
    inProgress: string;
    all: string;
    unread: string;
    markAllRead: string;
    remove: string;
    alertsEmpty: string;
    unreadEmpty: string;
    settings: string;
    loadMore: string;
    catOrders: string;
    catMessages: string;
    catShops: string;
    catPromotions: string;
    catReco: string;
    catSecurity: string;
  };
  notifPrefs: {
    title: string;
    intro: string;
    sectionPhone: string;
    all: string;
    allHint: string;
    sectionCategories: string;
    messages: string;
    messagesHint: string;
    orders: string;
    ordersHint: string;
    delivery: string;
    deliveryHint: string;
    followedShops: string;
    followedShopsHint: string;
    promotions: string;
    promotionsHint: string;
    sponsored: string;
    sponsoredHint: string;
    recommendations: string;
    recommendationsHint: string;
    shopStreak: string;
    shopStreakHint: string;
    security: string;
    securityHint: string;
    sectionPrivacy: string;
    messagePreview: string;
    messagePreviewHint: string;
    sectionQuiet: string;
    quietHours: string;
    quietHint: string;
    from: string;
    to: string;
    dailyLimit: string;
    dailyLimitHint: string;
    saved: string;
    saveError: string;
    appHint: string;
  };
  wallet: {
    title: string;
    guestHint: string;
    topUpSimulated: string;
    modeDeposit: string;
    modeDepositSub: string;
    modeWithdraw: string;
    modeWithdrawSub: string;
    history: string;
    emptyHistory: string;
    currency: string;
    amount: string;
    tabMe: string;
    tabSomeone: string;
    payHint: string;
    searchRecipient: string;
    youRecharge: string;
    myNumbers: string;
    saveNumbers: string;
    sendPay: string;
    confirmPay: string;
    ussdHint: string;
    forYou: string;
    vodacom: string;
    orange: string;
    airtel: string;
    emoneyPhone: string;
    card: string;
    cardPhone: string;
    qrHint: string;
    fromBalance: string;
    sendFromBalance: string;
    balanceHint: string;
    transferOk: string;
    verifyState: string;
    connectionLost: string;
    expiredPay: string;
    txnRefund: string;
    txnPurchase: string;
    txnReceived: string;
    txnSent: string;
    txnAdjustment: string;
    heldChip: string;
  };
  shopExtra: {
    followerOne: string;
    followerOther: string;
  };
  wanted: {
    tab: string;
    title: string;
    empty: string;
    budget: string;
    newShop: string;
    used: string;
    publishWanted: string;
    publishSell: string;
    publishChooser: string;
    iHaveIt: string;
    accept: string;
    accepted: string;
    contact: string;
    myRequests: string;
    alreadyInShop: string;
    guestHint: string;
    overBudget: string;
    addProduct: string;
    removeProduct: string;
    productN: string;
    publishMany: string;
  };
  montage: {
    title: string;
    hint: string;
    music: string;
    none: string;
    analyze: string;
    analyzing: string;
    blur: string;
    stampLogo: string;
    stampPrice: string;
    addText: string;
    textPrompt: string;
    textPlaceholder: string;
    needPrice: string;
    deleteOverlay: string;
    resizeOverlay: string;
    overlayHint: string;
    cropZoom: string;
    eraser: string;
    apply: string;
    skip: string;
    needLogo: string;
    noSuggestions: string;
    importDevice: string;
    importing: string;
    maxOneMinute: string;
    clipWindow: string;
    clipPlay: string;
    clipPause: string;
    clipHint: string;
    cutImage: string;
    cutMontage: string;
    cutSilent: string;
    excerpt: string;
    importOk: string;
    undo: string;
    pickColor: string;
    brush: string;
    reset: string;
    select: string;
    autoFill: string;
    searchOnline: string;
    search: string;
    searchPlaceholder: string;
    searching: string;
    searchEmpty: string;
    searchHint: string;
    tempOnly: string;
    fetchOnline: string;
    slidesTitle: string;
    slidesHint: string;
    changeMotion: string;
    motionZoomIn: string;
    motionZoomOut: string;
    motionPanLeft: string;
    motionPanRight: string;
    motionPanUp: string;
    optional: string;
    openHint: string;
    needMedia: string;
    activeSound: string;
    activeMotion: string;
    done: string;
  };
  publish: {
    titleProduct: string;
    titlePlaceholder: string;
    shop: string;
    media: string;
    category: string;
    categoryHint: string;
    moreOptions: string;
    moreOptionsHint: string;
    colors: string;
    colorsHint: string;
    sizes: string;
    sizesHint: string;
    sizesClothing: string;
    sizesShoes: string;
    sizesBed: string;
    optionsSelected: string;
  };
  orderStatus: {
    PAID: string;
    ASSIGNED: string;
    FULFILLING: string;
    OUT_FOR_DELIVERY: string;
    READY_FOR_PICKUP: string;
    AWAITING_CONFIRM: string;
    PICKED_UP: string;
    DELIVERED: string;
    FAILED: string;
    REFUNDED: string;
    CANCELLED: string;
    COURIER_TO_SHOP: string;
    COLLECTED: string;
    NEAR: string;
    ARRIVED: string;
    RETURNED: string;
    OTHER: string;
  };
  tickets: {
    events: string;
    myTickets: string;
    buy: string;
    nonRefundable: string;
    acceptPolicy: string;
    soldOut: string;
    requestRefund: string;
    showQr: string;
    access: string;
  };
  /** Notifications push envoyées par le serveur (langue du destinataire). */
  push: {
    newOrderTitle: string;
    newOrderPickup: string;
    newOrderDelivery: string;
    someClient: string;
    newMessage: string;
  };
  /** Cloche + push des routes serveur (langue du destinataire). */
  notices: {
    hostFallback: string;
    viewerFallback: string;
    followerFallback: string;
    guestFallback: string;
    creatorFallback: string;
    memberFallback: string;
    liveOnStageTitle: string;
    liveOnStageBody: string;
    liveStageAcceptedBody: string;
    liveStageNoFloorBody: string;
    liveInviteTitle: string;
    liveInviteBody: string;
    liveInviteDeclinedTitle: string;
    liveInviteDeclinedBody: string;
    liveGuestAcceptedTitle: string;
    liveGuestAcceptedBody: string;
    liveJoinRequestTitle: string;
    liveJoinRequestBody: string;
    liveHandRaisedTitle: string;
    liveHandRaisedBody: string;
    liveFloorGrantedTitle: string;
    liveFloorGrantedBody: string;
    liveFloorRevokedTitle: string;
    liveFloorRevokedBody: string;
    liveRequestDeclinedTitle: string;
    liveRequestDeclinedBody: string;
    liveStartedTitle: string;
    liveStartedBody: string;
    /** Titre du live écrit par le créateur (non traduit). */
    liveCustomBody: string;
    wantedOfferTitle: string;
    wantedOfferBody: string;
    receiptConfirmTitle: string;
    receiptConfirmBody: string;
    courierNearTitle: string;
    courierNearBody: string;
    shipdealPrivateTitle: string;
    shipdealPrivateBody: string;
    shipdealSentTitle: string;
    shipdealSentBody: string;
    shipdealPaidTitle: string;
    shipdealPaidBody: string;
    shipdealCancelledTitle: string;
    shipdealCancelledBody: string;
    shipdealCounterTitle: string;
    shipdealNewOfferTitle: string;
    shipdealProposalBody: string;
    shipdealRejectedTitle: string;
    shipdealRejectedBody: string;
    preorderPaidTitle: string;
    preorderPaidBody: string;
    preorderNewTitle: string;
    preorderNewBody: string;
    preorderSupplyTitle: string;
    preorderSupplyBody: string;
    preorderDelayTitle: string;
    preorderDelayBody: string;
    preorderPartialTitle: string;
    preorderPartialBody: string;
    preorderReceivedTitle: string;
    preorderReceivedBody: string;
    preorderReadyTitle: string;
    preorderReadyBody: string;
    preorderPickupTitle: string;
    preorderPickupBody: string;
    preorderDeliveryRequestTitle: string;
    preorderDeliveryRequestBody: string;
    preorderFeeTitle: string;
    preorderFeeBody: string;
    preorderDeliveryPaidTitle: string;
    preorderDeliveryPaidBody: string;
    preorderCancelRequestTitle: string;
    preorderCancelRequestBody: string;
    preorderCancelRefusedTitle: string;
    preorderCancelRefusedBody: string;
    preorderRefundedTitle: string;
    preorderRefundedBody: string;
    preorderUnavailableTitle: string;
    preorderUnavailableBody: string;
    preorderRefundPendingTitle: string;
    preorderRefundPendingBody: string;
    preorderRefundDueTitle: string;
    preorderRefundDueBody: string;
    preorderRefundOverdueTitle: string;
    preorderRefundOverdueBody: string;
    preorderSellerSuspendedTitle: string;
    preorderSellerSuspendedBody: string;
    preorderShopReactivatedTitle: string;
    preorderShopReactivatedBody: string;
    orderRefundDoneTitle: string;
    orderRefundDoneBody: string;
    orderRefundPendingTitle: string;
    orderRefundPendingBody: string;
    orderRefundOverdueTitle: string;
    orderRefundOverdueBody: string;
    orderRefundDueTitle: string;
    orderRefundDueBody: string;
    orderRefundReclaimedTitle: string;
    orderRefundReclaimedBody: string;
    orderRefundSuspendedTitle: string;
    orderRefundSuspendedBody: string;
    orderRefundReactivatedTitle: string;
    orderRefundReactivatedBody: string;
    orderRefundShareTitle: string;
    orderRefundShareBody: string;
    securityTitle: string;
    securityEmailSubject: string;
    securityIntro: string;
    securityWhen: string;
    securityDevice: string;
    securityIp: string;
    securityLimited: string;
    securityAdvice: string;
  };
};

const fr: Messages = {
  nav: {
    home: "Accueil",
    discover: "Découvrir",
    publish: "Publier",
    sellVideo: "Vendre",
    messages: "Messages",
    cart: "Panier",
    profile: "Profil",
    wallet: "Portefeuille",
    company: "Société",
    notifications: "Notifications",
  },
  auth: {
    login: "Connexion",
    register: "S'inscrire",
    loginTitle: "Connexion",
    loginHint: "Accédez à votre portefeuille et vos boutiques",
    email: "E-mail",
    emailOptional: "E-mail (optionnel)",
    emailInvalid: "E-mail invalide",
    identifier: "E-mail ou téléphone",
    phone: "Téléphone",
    phoneInvalid: "Numéro invalide pour ce pays",
    phoneTaken: "Ce numéro est déjà utilisé",
    password: "Mot de passe",
    name: "Nom",
    nameInvalid: "Indique ton nom (2 caractères min.)",
    submit: "Se connecter",
    submitting: "Connexion…",
    noAccount: "Pas encore de compte ?",
    createAccount: "Créer un compte",
    welcome: "Bienvenue sur Kwetu Shop",
    failed: "Connexion impossible",
    registerTitle: "Créer un compte",
    registerHint: "Pour acheter, liker et suivre — vendre vient après",
    registerSubmit: "S'inscrire",
    registerSubmitting: "Création…",
    hasAccount: "Déjà un compte ?",
    welcomeTitle: "Compte créé !",
    welcomeLead: "Bienvenue sur Kwetu Shop,",
    welcomeCta: "Découvrir ShopFeed",
    welcomeContinue: "Continuer",
    welcomePhoneNote:
      "Pense à ajouter ton vrai numéro WhatsApp dans ton profil.",
    registerFailed: "Inscription impossible",
    accountDisabled: "Compte désactivé — contenu interdit",
    forgotLink: "Mot de passe oublié ?",
    forgotTitle: "Réinitialiser le mot de passe",
    forgotHint: "Entre ton e-mail ou ton téléphone pour recevoir un code OTP",
    forgotOtpHint: "Valide le code OTP puis choisis un nouveau mot de passe",
    sendOtp: "Envoyer le code OTP",
    sendingOtp: "Envoi du code…",
    otpSent: "Si un compte existe, le code est parti sur WhatsApp et/ou par e-mail.",
    otpCode: "Code OTP",
    otpInvalid: "Code OTP invalide",
    otpExpired: "Code OTP expiré — redemande un nouveau code",
    otpValidFor: "Code valable encore {time}",
    newPassword: "Nouveau mot de passe",
    confirmPassword: "Confirmer le mot de passe",
    passwordMismatch: "Les mots de passe ne correspondent pas",
    resetPassword: "Mettre à jour le mot de passe",
    resetting: "Mise à jour…",
    resendOtp: "Renvoyer un code",
    changeIdentifier: "Modifier l’e-mail ou le numéro",
    resetDone: "Mot de passe mis à jour — reconnecte-toi",
    resetRequestFailed: "Envoi OTP impossible",
    resetConfirmFailed: "Réinitialisation impossible",
    phoneTakenHelp:
      "Ce numéro existe déjà. Tu peux récupérer le compte avec un OTP.",
    goForgotPassword: "Changer mon mot de passe",
    birthDate: "Date de naissance",
    birthDateHint:
      "Comme sur ta pièce d’identité. Les autres utilisateurs ne la voient pas.",
    birthDateInvalid: "Date de naissance invalide",
    birthDateTitle: "Ta date de naissance",
    birthDateText:
      "Elle est obligatoire pour utiliser ton compte. Vérifie-la bien : tu ne pourras plus la changer toi-même.",
    birthDateSave: "Enregistrer",
    birthDateSaving: "Enregistrement…",
    birthDateFailed: "Enregistrement impossible. Réessaie.",
    ageTooYoung: "Tu ne peux pas encore utiliser un compte Kwetu Shop.",
    deleteMyData: "Supprimer mes données",
    signOut: "Se déconnecter",
    viaPhoneHint: "Numéro avec l’indicatif du pays",
    viaEmailHint: "Connexion avec ton e-mail",
    continueGoogle: "Continuer avec Google",
    continueFacebook: "Continuer avec Facebook",
    continueTiktok: "Continuer avec TikTok",
    socialHint: "E-mail déjà inscrit ? Connecte-toi avec ton e-mail ou ton numéro, puis relie le réseau dans l’app.",
    termsAcceptPrefix: "J’accepte les",
    termsShort: "CGU",
    termsRead: "Lire",
    termsRequired: "Accepte les CGU pour créer ton compte.",
    termsSheetTitle: "Conditions de Kwetu Shop",
    termsTabTerms: "CGU",
    termsTabPrivacy: "Confidentialité",
    termsVersion: "Version {v} · mise à jour le {date}",
    termsFrenchOnly: "",
    termsAccept: "J’ai lu et j’accepte",
    termsAccepted: "CGU acceptées",
    termsLoadFailed: "Texte indisponible pour le moment. Tu peux le lire sur la page {link}.",
    termsSocialNotice: "En continuant avec Google, Facebook ou TikTok, tu acceptes les {terms} et la {privacy}.",
    termsPrivacyLink: "Politique de confidentialité",
    termsFirstTitle: "Accepte les CGU",
    termsUpdateTitle: "Nos CGU ont changé",
    termsFirstText: "Pour continuer à utiliser Kwetu Shop, lis et accepte les conditions générales d’utilisation (version {v} du {date}).",
    termsUpdateText: "Une nouvelle version des conditions générales d’utilisation est en vigueur (version {v} du {date}). Lis-la et accepte-la pour continuer à utiliser Kwetu Shop.",
    termsReadAction: "Lire les CGU",
    termsAcceptNow: "J’accepte",
    termsAccepting: "Enregistrement…",
    termsOutdated: "Les CGU viennent d’être mises à jour : relis la dernière version.",
    termsAcceptFailed: "Enregistrement impossible. Réessaie.",
    socialNotLinked: "Cet e-mail a déjà un compte Kwetu Shop : connecte-toi avec ton e-mail ou ton numéro. Tu pourras relier {provider} dans l’app (Paramètres → Comptes connectés).",
    socialUnavailable: "Connexion {provider} indisponible pour le moment.",
    socialFailed: "Connexion avec {provider} impossible. Réessaie.",
    or: "ou",
    countrySearch: "Pays ou indicatif",
    closeList: "Fermer la liste",
    noCountry: "Aucun pays",
    chooseCountry: "Choisir le pays",
    phoneDigits: "{n} chiffres",
    phoneTooShort: "Le numéro {country} doit avoir {n} chiffres.",
    withZero: "avec le 0",
    withoutZero: "sans le 0",
    emailPlaceholder: "ex.  toi@mail.com",
    passwordRequired: "Entre ton mot de passe.",
    showPassword: "Afficher le mot de passe",
    hidePassword: "Masquer le mot de passe",
    loginWelcome: "Accède à ton compte et profite d’une expérience shopping unique.",
    termsNetworkNotice: "En continuant avec un réseau, tu acceptes les {terms} et la {privacy}.",
    phoneNumber: "Numéro de téléphone",
    contactRequired: "Entre ton numéro ou ton e-mail.",
    contactHint: "Téléphone, e-mail ou les deux : un seul suffit.",
    contactHintEmailOnly: "Sans numéro : WhatsApp provisoire ({dial}…), pas pour te connecter. Remplace-le dans ton profil.",
    registerHeading: "Crée ton compte",
    registerLead: "Rejoins Kwetu Shop en 1 minute",
    namePlaceholder: "Prénom et nom",
    passwordMinPlaceholder: "{n} caractères minimum",
    passwordShort: "Le mot de passe doit contenir au moins {n} caractères.",
    pwTooShort: "Trop court · {n} caractères min.",
    pwWeak: "Mot de passe faible",
    pwFair: "Mot de passe moyen",
    pwGood: "Bon mot de passe",
    pwStrong: "Mot de passe solide",
    pwTip: "ajoute {what}",
    pwTipCase: "des majuscules",
    pwTipDigit: "des chiffres",
    pwTipSymbol: "un symbole",
  },
  media: {
    nsfwRejected: "Média refusé — contenu sexuel explicite interdit",
    moderationUnavailable: "Modération indisponible — réessayez plus tard",
  },
  settings: {
    appearance: "Apparence",
    appearanceHint: "Thème et langue de l'application",
    languageAndTheme: "Langue et thème",
    language: "Langue",
    languageHint: "Français, English ou Português",
    theme: "Thème",
    themeHint: "Clair ou sombre",
    themeLight: "Clair",
    themeDark: "Sombre",
    languageUpdated: "Langue : français",
    themeUpdated: "Thème enregistré",
    logout: "Se déconnecter",
    privacy: "Confidentialité",
    terms: "CGU",
    deleteAccount: "Supprimer mon compte et mes données",
    helpVendor: "Aide vendeur",
    shiprewards: "Programme ShopRewards",
  },
  hours: {
    title: "Horaires boutique",
    hint: "Optionnel. Indiquez vos jours, l’ouverture et la fermeture, ou restez toujours disponible. Le client les voit sur ses commandes.",
    always: "Toujours disponible",
    scheduled: "Jours et heures",
    start: "Ouverture",
    end: "Fermeture",
    days: "Jours d’ouverture",
    closeAt: "Fermeture",
    openDays: "Jours",
    saved: "Horaires enregistrés",
    saveFailed: "Enregistrement impossible",
    shop: "Boutique",
    d0: "Dim",
    d1: "Lun",
    d2: "Mar",
    d3: "Mer",
    d4: "Jeu",
    d5: "Ven",
    d6: "Sam",
  },
  common: {
    back: "Retour",
    close: "Fermer",
    loading: "Chargement",
    cancel: "Annuler",
    save: "Enregistrer",
    next: "Suivant",
    see: "Voir",
    copyImpossible: "Copie impossible",
    kinshasa: "Kinshasa",
  },
  feed: {
    tabFollowing: "Abonnements",
    tabForYou: "Pour toi",
    tabWanted: "Je cherche",
    loginToFollowTitle: "Connectez-vous pour voir vos abonnements",
    loginToFollowHint:
      "Suivez des boutiques, aimez, achetez ou partagez : tout ça apparaîtra ici.",
    emptyFollowingTitle: "Rien dans Abonnements",
    emptyFollowingHint:
      "Ici : nouveautés des boutiques suivies, plus tes likes, achats, commandes reçues et partages.",
    exploreForYou: "Explorer Pour toi",
    emptyForYouTitle: "Aucune annonce encore",
    emptyForYouHint: "Soyez le premier à publier sur Kwetu Shop",
    moneyProtected: "Tu paies. On bloque. Reçu = vendeur payé.",
    like: "Like",
    msg: "Msg",
    comments: "Commentaires",
    commentsTitle: "Commentaires",
    commentPlaceholder: "Écrire un commentaire…",
    commentEmpty: "Soyez le premier à commenter",
    commentFailed: "Impossible de commenter",
    commentSend: "Envoyer",
    share: "Partager",
    messageSeller: "Message au vendeur",
    likeFailed: "Impossible d'aimer",
    favAdd: "Ajouter aux favoris",
    favRemove: "Retirer des favoris",
    favFailed: "Favori non enregistré. Réessaie.",
    conversationFailed: "Impossible d'ouvrir la conversation",
    newListing: "Nouveau",
    reviews: "avis",
  },
  discover: {
    searchPlaceholder: "Rechercher un produit, vendeur…",
    categoriesHeading: "Catégories",
    trendsHeading: "Tendances à Kinshasa",
    featuredHeading: "À la une",
    videoHeading: "Vidéos et sons",
    budgetHeading: "Petits prix",
    resultsHeading: "Tous les produits",
    searchHeading: "Résultats",
    emptyResults: "Aucun résultat",
    nearMe: "Près de moi",
    challengeHeading: "Challenge du jour",
    challengeMission: "Mission",
    challengePulse: "En ce moment",
    storiesHeading: "Stories partenaires",
    storySponsored: "Sponsorisé",
    storyClose: "Fermer les stories",
    storyNext: "Story suivante",
    storyAuto: "Lecture auto",
    storyPaused: "En pause",
    storyHelp: "Glisse ← → pour changer · maintiens pour mettre en pause",
    storyHelpDesktop: "← → pour changer · maintiens le clic pour mettre en pause · Échap pour fermer",
    storyNoticeTitle: "Lecture automatique",
    storyNoticeText: "Les stories partenaires défilent toutes seules et en boucle, comme les statuts WhatsApp ou les stories Facebook. Le son des vidéos est activé.",
    storyNoticeOk: "J’ai compris",
    storyCtaProduct: "Voir le produit",
    storyCtaDiscover: "Découvrir",
    storyCtaLink: "Ouvrir le lien",
    storySoundOn: "Activer le son",
    storySoundOff: "Couper le son",
    storyOpen: "Voir la story",
    storyBadge: "Sponsorisé",
    challengeJoin: "Je relève",
    challengeJoinPlus: "+1 Je relève",
    challengeJoined: "Relevé",
    participants: "participant",
    participantsOther: "participants",
    seeAll: "Voir tout",
    featured: "À la une",
    videoOfMoment: "Vidéo du moment",
    views: "vues",
    popularHeading: "Catégories populaires",
    dealsHeading: "Meilleures offres",
  },
  shop: {
    notFound: "Boutique introuvable",
    backToFeed: "Retour au feed",
    ref: "réf.",
    productOne: "produit",
    productOther: "produits",
    contactUnpublished: "Contact non publié",
    seeAddress: "Voir l'adresse",
    copyLink: "Copier le lien",
    share: "Partager",
    qr: "Code QR",
    qrHint: "Colle ce code au mur. Un scan ouvre la boutique et son catalogue.",
    shareQr: "Partager le code",
    verifiedTitle: "BOUTIQUE VÉRIFIÉE",
    unverifiedTitle: "BOUTIQUE NON VÉRIFIÉE",
    unverifiedWarn: "Cette boutique n’a pas encore été vérifiée par Kwetu Shop. Restez prudent avant de payer.",
    topBadge: "Top ventes · Super réductions",
    salesOne: "vente",
    salesOther: "ventes",
    promoOne: "article en promo",
    promoOther: "articles en promo",
    starsAria: "étoiles sur 5",
    verifiedShort: "Identité du vendeur vérifiée par Kwetu Shop",
    unverifiedShort: "Boutique non vérifiée",
    posterScan: "Scanne-moi !",
    posterBadgeVerified: "BOUTIQUE VÉRIFIÉE PAR KWETU SHOP",
    posterBadge: "BOUTIQUE SUR KWETU SHOP",
    posterPitch: "Découvre la boutique, les prix et les nouveautés en vidéo.",
    posterStep1: "Ouvre la caméra",
    posterStep2: "Vise le code",
    posterStep3: "Commande sur Kwetu Shop",
    posterSlogan: "« La créativité devient une opportunité. »",
    posterPrint: "Imprimer / PDF",
    posterPdf: "Télécharger PDF",
    posterImage: "Image",
    posterHint: "Affiche A4 à coller en boutique : un scan ouvre le catalogue.",
    message: "Message",
    logo: "Logo boutique",
    logoHint: "Image carrée — visible partout avec le nom de la boutique",
    logoSaved: "Logo enregistré",
    changeLogo: "Changer le logo",
    currency: "Monnaie",
    currencyHint: "Monnaie affichée pour cette boutique",
    linkCopied: "Lien boutique copié",
    coordinates: "Coordonnées",
    openInMaps: "Ouvrir dans Maps →",
    searchPlaceholder: "Rechercher un produit…",
    filterAll: "Tout",
    emptyTitle: "Aucun produit",
    emptyFilter: "Aucun résultat pour ce filtre",
    emptyNone: "Cette boutique n'a pas encore d'annonces actives",
    interestedIn: "Bonjour, je suis intéressé par",
    messageFailed: "Message impossible",
    discoverShop: "Découvrez",
    seeShop: "Voir la boutique",
    seeMore: "Voir plus",
    seeLess: "Voir moins",
  },
  product: {
    payFromWallet: "Payer au téléphone — argent bloqué jusqu’à la réception",
    likes: "j'aime",
    comments: "commentaires",
    commentAria: "Commentaires",
    color: "Couleur",
    size: "Taille",
    sold: "Déjà vendu",
    unavailable: "Indisponible",
    addToCart: "Ajouter au panier",
    adding: "Ajout…",
    added: "Ajouté",
    statViews: "vues",
    statLikes: "j’aime",
    statReviews: "avis",
    statSold: "vendus",
    inStock: "En stock",
    outOfStock: "Rupture de stock",
    stockLeftOne: "{n} restant",
    stockLeftOther: "{n} restants",
    soldProtectedOne: "{n} déjà vendu · paiement protégé par Kwetu Shop",
    soldProtectedOther: "{n} déjà vendus · paiement protégé par Kwetu Shop",
    protectedUntil: "Paiement protégé par Kwetu Shop jusqu’à la réception",
    shopNews: "Nouveautés de la boutique",
    seeAll: "Tout voir",
    newBadge: "Nouveau",
    payNow: "Payer maintenant",
    processing: "Traitement…",
    contactSeller: "Contacter le vendeur",
    likeAria: "Aimer",
    messageAria: "Message vendeur",
    insufficientTitle: "Solde insuffisant",
    topUpCta: "Recharger mon compte",
    onShipShop: "sur Kwetu Shop",
    manageOwn: "Votre produit",
    edit: "Modifier",
    archive: "Archiver",
    republish: "Republier",
    delete: "Supprimer",
    editTitle: "Modifier le produit",
    save: "Enregistrer",
    cancel: "Annuler",
    archived: "Produit archivé",
    republished: "Produit republié",
    deleted: "Produit supprimé",
    updated: "Produit mis à jour",
    deleteConfirm: "Supprimer définitivement ce produit ?",
    deleteBlocked: "Lié à un paiement — archivez-le plutôt",
  },
  buy: {
    cta: "Acheter",
    payPhone: "Payer au téléphone",
    loginTitle: "Connecte-toi pour acheter",
    loginHint: "Même écran — tu reviens tout de suite à cette vidéo.",
    phoneRequired: "Indique un numéro avec l’indicatif pays",
    gpsRequired: "Partage ta position GPS pour livrer ici",
    payFailed: "Achat impossible",
    buyOk: "Payé et bloqué — le vendeur est payé quand tu reçois",
    realVideo: "Vidéo du vrai article",
    needMore: "Il te faut",
    topUpHint: "Recharge ici, sans quitter l’achat.",
    heldLine: "Tu paies. On bloque. Le vendeur est payé quand tu reçois.",
    confirmUssd: "J’ai validé sur le téléphone",
    topUpFailed: "Recharge impossible",
    topUpOk: "Compte rechargé",
    held: "Payé et bloqué",
    onTheWay: "En route",
    readyPickup: "Prêt au retrait",
    sellerPaid: "Reçu, vendeur payé",
    receipt: "Reçu de la commande",
    receiptHint: "À garder ou à partager : PDF A4 ou image.",
    firstSaleHint: "Première vente : scanne le QR et remets le colis.",
    zoomHint: "Pince ou double-tape pour zoomer",
    zoomOpen: "Agrandir la photo",
    zoomClose: "Fermer le zoom",
    stock: "Stock",
    addCart: "Ajouter au panier",
    viewProduct: "Voir le produit",
    chat: "Discuter",
    reserve: "Réserver",
    bagOnly: "Ajouter au sac seulement",
    soldOut: "Rupture de stock",
    reserved: "Réservation demandée : le vendeur confirmera",
    reserveMessage: "Bonjour, je souhaite réserver",
    addedCart: "Dans le panier — tu paies en 1 clic",
    keepScrolling: "Continuer à scroller",
    shopQr: "QR de cette boutique",
    qrUntilLast:
      "Chaque article a son QR. Quand cette boutique l’a remis, son QR se termine et ce produit seul est payé après confirmation.",
    pickItem: "Quel article tu remets ?",
    goCart: "Aller au panier",
    payUseCart: "Seul cet article est payé ici : ton panier reste tel quel",
    ownItem: "C'est ton article : tu ne peux pas l'acheter avec ce compte.",
    managedItem:
      "Tu gères cette boutique : cet achat sera une vraie commande, payée avec ton portefeuille.",
    alreadyInCart: "Déjà dans le panier",
  },
  cart: {
    title: "Panier",
    guestHint: "Connecte-toi pour voir ton sac.",
    itemOne: "article",
    itemOther: "articles",
    empty: "Votre panier est vide",
    discover: "Découvrir",
    unavailable: "Plus disponible",
    confirmPurchase: "Confirmer l'achat",
    cancelCart: "Annuler le panier",
    payOnly: "Payer seulement cet article",
    payWholeCart: "Payer tout le panier",
    payingOnly: "Vous payez un seul article. Les autres restent au panier.",
    removeAria: "Retirer du panier",
    payWithDelivery: "Payer avec livraison",
    payAtShop: "Payer en boutique",
    payItems: "Payer les articles",
    removeOwn: "Retire ton propre article pour payer",
    perShopQr:
      "Chaque boutique reçoit seulement ses articles — 1 QR à scanner.",
    insufficient: "Solde insuffisant — rechargez votre portefeuille",
  },
  share: {
    aria: "Partager",
    copyLink: "Copier le lien",
    moreApps: "Plus d'apps",
    copied: "Lien Kwetu Shop copié",
    copyFailed: "Copie impossible",
  },
  follow: {
    follow: "Suivre",
    following: "Suivi",
    subscribe: "S'abonner",
    subscribed: "Abonné",
    failed: "Impossible de suivre",
  },
  categories: {
    Tech: "Tech",
    Mode: "Mode",
    Vêtements: "Vêtements",
    Chaussures: "Chaussures",
    "Sacs & bijoux": "Sacs & bijoux",
    Aliment: "Aliment",
    Coiffure: "Coiffure",
    Maison: "Maison",
    Gaming: "Gaming",
    Beauté: "Beauté & soins",
    Parfum: "Parfum",
    Savon: "Savon",
    Lotion: "Lotion",
    Santé: "Santé",
    Auto: "Auto",
    Livres: "Livres",
    Sport: "Sport",
  },
  messages: {
    title: "Messages",
    empty:
      "Aucune conversation. Ouvrez une boutique et touchez l'icône Messages.",
    emptyHint: "Pour écrire à un nouveau vendeur, ouvrez sa boutique.",
    urgent: "Urgent",
    writePlaceholder: "Écrire un message…",
    ackPlaceholder: "Répondre pour acquitter l'urgence…",
    guestHint: "Connecte-toi pour voir tes messages.",
  },
  notifications: {
    title: "Notifications",
    empty: "Aucun message pour le moment",
    refresh: "Actualiser",
    seeAll: "Voir tous les messages",
    hint: "Nouveaux messages — actualisation auto toutes les 25 s",
    noPreview: "Nouvelle conversation",
    tabMessages: "Messages",
    tabComments: "Commentaires",
    commentsEmpty: "Aucun commentaire sur vos produits",
    commentsHint: "Messages et commentaires non lus",
    tabAlerts: "Alertes",
    inProgress: "En cours",
    all: "Toutes",
    unread: "Non lues",
    markAllRead: "Tout marquer comme lu",
    remove: "Supprimer",
    alertsEmpty: "Aucune alerte pour le moment",
    unreadEmpty: "Rien de non lu",
    settings: "Réglages des notifications",
    loadMore: "Voir plus",
    catOrders: "Commandes",
    catMessages: "Messages",
    catShops: "Boutiques",
    catPromotions: "Promotions",
    catReco: "Pour vous",
    catSecurity: "Sécurité",
  },
  notifPrefs: {
    title: "Notifications",
    intro: "Choisissez ce qui vous est envoyé sur le téléphone. Les alertes restent visibles dans la cloche.",
    sectionPhone: "Téléphone",
    all: "Toutes les notifications",
    allHint: "La sécurité du compte reste toujours active",
    sectionCategories: "Catégories",
    messages: "Messages",
    messagesHint: "Nouveaux messages, négociations et ShopDeal",
    orders: "Commandes et paiements",
    ordersHint: "Nouvelle commande, paiement, remboursement",
    delivery: "Livraison",
    deliveryHint: "Livreur assigné, en route, à proximité, arrivé",
    followedShops: "Boutiques suivies",
    followedShopsHint: "Nouveaux produits, lives et événements",
    promotions: "Promotions",
    promotionsHint: "Baisses de prix et offres des boutiques",
    sponsored: "Contenus sponsorisés",
    sponsoredHint: "Campagnes Boost des boutiques (toujours signalées « Sponsorisé »)",
    recommendations: "Recommandations",
    recommendationsHint: "Produits et boutiques susceptibles de vous plaire",
    shopStreak: "ShopStreak",
    shopStreakHint: "Rappels de série et missions",
    security: "Sécurité",
    securityHint: "Connexions et changements de compte : toujours envoyées",
    sectionPrivacy: "Confidentialité",
    messagePreview: "Aperçu des messages",
    messagePreviewHint: "Afficher le texte du message dans la notification",
    sectionQuiet: "Rythme",
    quietHours: "Heures silencieuses",
    quietHint: "Les alertes non urgentes attendent la fin de la plage. Messages, commandes, livraison et sécurité passent toujours.",
    from: "De",
    to: "À",
    dailyLimit: "Limite par jour",
    dailyLimitHint: "Nombre maximum d’alertes non urgentes par 24 h",
    saved: "Préférences enregistrées",
    saveError: "Enregistrement impossible",
    appHint: "Les notifications push arrivent sur l’app Kwetu Shop (Android / iOS).",
  },
  wallet: {
    title: "Mon portefeuille",
    guestHint: "Connectez-vous pour gérer votre solde",
    topUpSimulated: "Recharger",
    modeDeposit: "Déposer",
    modeDepositSub: "Ajouter de l’argent",
    modeWithdraw: "Retirer",
    modeWithdrawSub: "Vers Mobile Money",
    history: "Historique",
    emptyHistory: "Aucune transaction",
    currency: "Monnaie",
    amount: "Montant",
    tabMe: "Moi",
    tabSomeone: "Quelqu'un",
    payHint:
      "Vous payez Kwetu Shop avec votre réseau. Le bénéficiaire reçoit du e-money Kwetu Shop — un seul solde, quel que soit Airtel, Orange ou Vodacom.",
    searchRecipient: "Nom, boutique ou numéro",
    youRecharge: "Vous rechargez",
    myNumbers: "Mes numéros e-money",
    saveNumbers: "Enregistrer les numéros",
    sendPay: "Payer avec CinetPay",
    confirmPay: "Vérifier le paiement",
    ussdHint:
      "Le guichet CinetPay confirme le paiement. Kwetu Shop crédite le portefeuille ensuite.",
    forYou: "pour toi",
    vodacom: "Vodacom M-Pesa",
    orange: "Orange Money",
    airtel: "Airtel Money",
    emoneyPhone: "Votre numéro sur ce réseau",
    card: "Carte Visa / Mastercard",
    cardPhone: "Votre numéro de téléphone (demandé pour la carte)",
    qrHint: "Scannez ce code avec un téléphone pour payer.",
    fromBalance: "Solde Kwetu Shop",
    sendFromBalance: "Envoyer depuis mon solde",
    balanceHint:
      "Sans réseau : Kwetu Shop débite votre solde et crédite le bénéficiaire.",
    transferOk: "Transfert effectué",
    verifyState: "Vérifier l’état",
    connectionLost:
      "Connexion interrompue — on vérifie le paiement, sans renvoyer.",
    expiredPay: "Délai dépassé — relancez une nouvelle demande.",
    txnRefund: "Remboursement",
    txnPurchase: "Achat",
    txnReceived: "Reçu",
    txnSent: "Envoyé",
    txnAdjustment: "Ajustement",
    heldChip: "Solde bloqué",
  },
  shopExtra: {
    followerOne: "abonné",
    followerOther: "abonnés",
  },
  wanted: {
    tab: "Je cherche",
    title: "Je cherche",
    empty: "Aucune demande ouverte. Publiez ce que vous cherchez.",
    budget: "Budget max",
    newShop: "Neuf / magasin",
    used: "Occasion",
    publishWanted: "Je cherche",
    publishSell: "Vendre",
    publishChooser: "Que voulez-vous faire ?",
    iHaveIt: "J’ai ça",
    accept: "Accepter et mettre au panier",
    accepted: "Offre acceptée — ouvrez le panier pour payer",
    contact: "Écrire",
    myRequests: "Mes demandes",
    alreadyInShop: "Déjà en magasin",
    guestHint: "Connectez-vous pour publier une demande",
    overBudget: "Au-dessus du budget",
    addProduct: "Ajouter un autre produit",
    removeProduct: "Retirer",
    productN: "Produit",
    publishMany: "Publier les demandes",
  },
  montage: {
    title: "Montage",
    hint: "Le fichier reste dans le navigateur jusqu’à la publication. On n’enregistre que l’extrait d’1 minute du produit — l’original n’est pas gardé. Si la vidéo a déjà un son, elle devient muette.",
    music: "Musique / son",
    none: "Sans musique",
    analyze: "Détecter les objets",
    analyzing: "Analyse…",
    blur: "Masquer l’objet",
    stampLogo: "Tampon logo",
    stampPrice: "Tampon prix",
    addText: "Ajouter du texte",
    textPrompt: "Texte à afficher sur l’image",
    textPlaceholder: "Votre texte…",
    needPrice: "Indiquez d’abord le prix du produit",
    deleteOverlay: "Supprimer l’élément",
    resizeOverlay: "Redimensionner",
    overlayHint:
      "Glissez pour déplacer · coin pour redimensionner · zoom pour recadrer le logo",
    cropZoom: "Recadrer",
    eraser: "Gomme",
    apply: "Appliquer",
    skip: "Passer",
    needLogo: "Ajoutez d'abord le logo de votre boutique",
    noSuggestions: "Rien de détecté — pipettez le fond puis gommez",
    importDevice: "Importer musique ou vidéo",
    importing: "Import…",
    maxOneMinute: "1 minute sur le produit",
    clipWindow: "Extrait (1 min)",
    clipPlay: "Écouter l’extrait",
    clipPause: "Pause",
    clipHint:
      "Faites glisser pour choisir la minute jouée. Écoutez avant de publier.",
    cutImage: "Image avec son",
    cutMontage: "Montage avec son",
    cutSilent: "Sans son",
    excerpt: "Extrait du montage",
    importOk: "Son importé — choisissez 1 minute",
    undo: "Annuler",
    pickColor: "Pipette (couleur de fond)",
    brush: "Taille de gomme",
    reset: "Image d’origine",
    select: "Sélection",
    autoFill: "Fond auto (pixels autour)",
    searchOnline: "Trouver un son en ligne",
    search: "Chercher",
    searchPlaceholder: "Ex. rumba, jazz, actualités…",
    searching: "Recherche…",
    searchEmpty: "Aucun son libre trouvé — essayez un autre titre",
    searchHint:
      "Tapez un titre ou un style — on propose des sons libres à essayer tout de suite.",
    tempOnly: "Temporaire — supprimé après publication",
    fetchOnline: "Utiliser ce son",
    slidesTitle: "Images sur 1 minute",
    slidesHint:
      "Jusqu’à 12 images : elles défilent pendant la minute de son. Peu d’images = plus lent. Choisissez le mouvement de chaque vue.",
    changeMotion: "Animation",
    motionZoomIn: "Zoom avant",
    motionZoomOut: "Zoom arrière",
    motionPanLeft: "Travelling gauche",
    motionPanRight: "Travelling droit",
    motionPanUp: "Travelling haut",
    optional: "Optionnel",
    openHint: "Musique, animations et retouches — ouvrir les détails",
    needMedia: "Ajoutez d’abord des images ou une vidéo",
    activeSound: "Son",
    activeMotion: "Mouvement",
    done: "Terminé",
  },
  publish: {
    titleProduct: "Titre (produit)",
    titlePlaceholder: "iPhone 15 Pro Max 256Go",
    shop: "Boutique",
    media: "Images / vidéos",
    category: "Catégorie",
    categoryHint:
      "Touchez une catégorie — c’est là que les acheteurs cherchent ce type d’article.",
    moreOptions: "Taille et couleur",
    moreOptionsHint:
      "Aidez les acheteurs à trouver la bonne variante — plus clair, plus de ventes.",
    colors: "Couleurs",
    colorsHint: "Choisissez les teintes proposées pour cet article.",
    sizes: "Tailles",
    sizesHint: "Vêtements ou pointures — cochez ce que vous avez en stock.",
    sizesClothing: "Vêtements",
    sizesShoes: "Pointures",
    sizesBed: "Lit et draps (cm)",
    optionsSelected: "sélectionné(s)",
  },
  orderStatus: {
    PAID: "Payé et bloqué",
    ASSIGNED: "Livreur assigné",
    FULFILLING: "Préparation",
    OUT_FOR_DELIVERY: "En route",
    READY_FOR_PICKUP: "Prêt au retrait",
    AWAITING_CONFIRM: "Réception à confirmer",
    PICKED_UP: "Retiré",
    DELIVERED: "Livré",
    FAILED: "Échoué",
    REFUNDED: "Remboursé",
    CANCELLED: "Annulé",
    COURIER_TO_SHOP: "Livreur vers la boutique",
    COLLECTED: "Colis récupéré",
    NEAR: "Livreur proche",
    ARRIVED: "Livreur arrivé",
    RETURNED: "Retourné à la boutique",
    OTHER: "En cours",
  },
  tickets: {
    events: "Événements",
    myTickets: "Mes billets",
    buy: "Acheter",
    nonRefundable:
      "Non remboursable, sauf demande validée ou annulation de l’événement.",
    acceptPolicy: "J’accepte la politique non remboursable",
    soldOut: "Complet",
    requestRefund: "Demander un remboursement",
    showQr: "QR d’accès",
    access: "Présente ce QR à l’entrée",
  },
  push: {
    newOrderTitle: "Nouvelle commande",
    newOrderPickup: "retrait en boutique",
    newOrderDelivery: "à préparer pour la livraison",
    someClient: "Un client",
    newMessage: "Nouveau message",
  },
  notices: {
    hostFallback: "Le diffuseur",
    viewerFallback: "Un spectateur",
    followerFallback: "Un abonné",
    guestFallback: "Un invité",
    creatorFallback: "Un créateur",
    memberFallback: "Un membre",
    liveOnStageTitle: "Vous êtes sur scène",
    liveOnStageBody: "Le diffuseur vous a fait monter au live.",
    liveStageAcceptedBody: "Le diffuseur a accepté votre montée — caméra et micro activés.",
    liveStageNoFloorBody: "Sur scène — levez la main pour demander la parole.",
    liveInviteTitle: "Invitation sur scène",
    liveInviteBody: "{name} vous invite à monter au live — acceptez dans la room.",
    liveInviteDeclinedTitle: "Invitation refusée",
    liveInviteDeclinedBody: "{name} a décliné l’invitation sur scène.",
    liveGuestAcceptedTitle: "Invité sur scène",
    liveGuestAcceptedBody: "{name} a accepté et monte au live.",
    liveJoinRequestTitle: "Demande de monter au live",
    liveJoinRequestBody: "{name} veut rejoindre votre scène",
    liveHandRaisedTitle: "Main levée",
    liveHandRaisedBody: "{name} demande la parole.",
    liveFloorGrantedTitle: "Parole accordée",
    liveFloorGrantedBody: "Le diffuseur vous donne la parole — vous pouvez parler.",
    liveFloorRevokedTitle: "Parole retirée",
    liveFloorRevokedBody: "Le diffuseur a repris la parole — levez la main pour redemander.",
    liveRequestDeclinedTitle: "Demande refusée",
    liveRequestDeclinedBody: "Le diffuseur n’a pas accepté votre montée au live.",
    liveStartedTitle: "{name} est en live",
    liveStartedBody: "Rejoins le live shopping maintenant.",
    liveCustomBody: "{title}",
    wantedOfferTitle: "Nouvelle offre sur votre recherche",
    wantedOfferBody: "{name} a répondu à « {title} ».",
    receiptConfirmTitle: "Confirmer la réception",
    receiptConfirmBody: "{shop} · {product} a été scanné. Confirmez la réception pour clôturer la commande.",
    courierNearTitle: "Livreur à moins de 100 m",
    courierNearBody: "Votre livreur {courier} est proche. Préparez-vous à réceptionner {product}.",
    shipdealPrivateTitle: "ShopDeal privé",
    shipdealPrivateBody: "Offre personnalisée à {money}. Lien réservé à cet acheteur.",
    shipdealSentTitle: "ShopDeal envoyé",
    shipdealSentBody: "Votre offre à {money} a été envoyée.",
    shipdealPaidTitle: "ShopDeal payé",
    shipdealPaidBody: "Paiement confirmé · {money}",
    shipdealCancelledTitle: "ShopDeal annulé",
    shipdealCancelledBody: "Le vendeur a annulé l’offre. Le lien n’est plus valide.",
    shipdealCounterTitle: "Contre-proposition reçue",
    shipdealNewOfferTitle: "Nouvelle offre ShopDeal",
    shipdealProposalBody: "Proposition à {money}",
    shipdealRejectedTitle: "ShopDeal refusé",
    shipdealRejectedBody: "L’offre privée a été refusée.",
    preorderPaidTitle: "Précommande confirmée",
    preorderPaidBody: "{product} · {money} payés. Disponibilité estimée : {eta}.",
    preorderNewTitle: "Nouvelle précommande payée",
    preorderNewBody: "{buyer} a payé {qty} × {product} ({money}). {net} sont déjà sur votre portefeuille pour préparer la commande.",
    preorderSupplyTitle: "Approvisionnement lancé",
    preorderSupplyBody: "La boutique fait venir {product}. Date estimée : {eta}.",
    preorderDelayTitle: "Nouvelle date estimée",
    preorderDelayBody: "{product} : l’approvisionnement prend du retard. Nouvelle date estimée : {eta}. {reason}",
    preorderPartialTitle: "Réception partielle",
    preorderPartialBody: "{product} : {got} sur {qty} unités reçues pour vous.",
    preorderReceivedTitle: "Produit reçu en boutique",
    preorderReceivedBody: "{product} est arrivé. La boutique vérifie votre colis.",
    preorderReadyTitle: "Votre colis est prêt",
    preorderReadyBody: "{product} : choisissez le retrait en boutique ou la livraison.",
    preorderPickupTitle: "Retrait en boutique demandé",
    preorderPickupBody: "{buyer} viendra retirer {product}.",
    preorderDeliveryRequestTitle: "Livraison demandée",
    preorderDeliveryRequestBody: "{buyer} demande la livraison de {product}.",
    preorderFeeTitle: "Frais de livraison à accepter",
    preorderFeeBody: "{product} : livraison à {money}. Acceptez pour lancer la livraison.",
    preorderDeliveryPaidTitle: "Livraison payée",
    preorderDeliveryPaidBody: "{buyer} a payé la livraison de {product} ({money}).",
    preorderCancelRequestTitle: "Annulation demandée",
    preorderCancelRequestBody: "{buyer} demande l’annulation de la précommande {product}.",
    preorderCancelRefusedTitle: "Annulation refusée",
    preorderCancelRefusedBody: "La boutique poursuit votre précommande {product}. {note}",
    preorderRefundedTitle: "Précommande remboursée",
    preorderRefundedBody: "{product} : {money} remboursés sur votre solde.",
    preorderUnavailableTitle: "Produit indisponible",
    preorderUnavailableBody: "{product} ne peut pas être obtenu. {money} remboursés sur votre solde.",
    preorderRefundPendingTitle: "Précommande annulée · remboursement en attente",
    preorderRefundPendingBody: "{product} : la boutique doit rendre l’avance reçue avant le {deadline}. Vous serez remboursé de {money} automatiquement.",
    preorderRefundDueTitle: "Avance à rendre avant le {deadline}",
    preorderRefundDueBody: "{product} annulée : il faut {net} sur votre portefeuille avant le {deadline} pour rembourser {buyer}. Retraits et nouvelles précommandes sont bloqués d’ici là ; sinon vos boutiques seront suspendues.",
    preorderRefundOverdueTitle: "Remboursement toujours en attente",
    preorderRefundOverdueBody: "{product} : la boutique n’a pas rendu l’avance à temps et a été suspendue. Vous serez remboursé de {money} dès qu’elle l’aura rendue. Le support Kwetu Shop peut vous aider.",
    preorderSellerSuspendedTitle: "Boutiques suspendues",
    preorderSellerSuspendedBody: "L’avance de {product} n’a pas été rendue à temps : vos boutiques sont suspendues. Rechargez votre portefeuille de {net} : elles seront réactivées dès que {buyer} sera remboursé.",
    preorderShopReactivatedTitle: "Boutiques réactivées",
    preorderShopReactivatedBody: "{buyer} a été remboursé pour {product} : vos boutiques sont de nouveau actives.",
    orderRefundDoneTitle: "Vous êtes remboursé de {money}",
    orderRefundDoneBody: "{product} : l’équipe Kwetu Shop a accordé votre remboursement. {money} sont sur votre solde.",
    orderRefundPendingTitle: "Remboursement accordé · en attente",
    orderRefundPendingBody: "{product} : {money} vous seront versés automatiquement dès que la boutique aura rendu l’argent de la vente. Elle a jusqu’au {deadline}.",
    orderRefundOverdueTitle: "Remboursement toujours en attente",
    orderRefundOverdueBody: "{product} : la boutique n’a pas rendu l’argent à temps et a été suspendue. Vous recevrez {money} dès qu’elle l’aura rendu. Le support Kwetu Shop peut vous aider.",
    orderRefundDueTitle: "{due} à rendre avant le {deadline}",
    orderRefundDueBody: "{product} : après un signalement, l’équipe Kwetu Shop a accordé le remboursement du client. Il faut {due} sur votre portefeuille avant le {deadline}. Retraits et transferts sont bloqués d’ici là ; sinon vos boutiques seront suspendues.",
    orderRefundReclaimedTitle: "Vente remboursée au client",
    orderRefundReclaimedBody: "{product} : après un signalement, l’équipe Kwetu Shop a remboursé le client. {due} ont été repris sur votre portefeuille, le montant reçu pour cette vente.",
    orderRefundSuspendedTitle: "Boutiques suspendues",
    orderRefundSuspendedBody: "Le remboursement du client pour {product} n’a pas été couvert à temps : vos boutiques sont suspendues. Mettez {due} sur votre portefeuille : elles seront réactivées dès que le client sera remboursé.",
    orderRefundReactivatedTitle: "Boutiques réactivées",
    orderRefundReactivatedBody: "Le client a été remboursé pour {product} : vos boutiques sont de nouveau actives.",
    orderRefundShareTitle: "{due} repris sur votre solde",
    orderRefundShareBody: "La commande « {product} » a été remboursée au client : le montant reçu pour cette commande a été repris.",
    securityTitle: "Alerte de sécurité — tentatives de connexion",
    securityEmailSubject: "Alerte de sécurité — tentative de connexion à votre compte Kwetu Shop",
    securityIntro: "Nous avons détecté plusieurs tentatives de connexion avec un mot de passe incorrect sur votre compte.",
    securityWhen: "Date et heure : {when} (Africa/Kinshasa)",
    securityDevice: "Appareil : {device}",
    securityIp: "Adresse IP : {ip}",
    securityLimited: "Par mesure de sécurité, les connexions par mot de passe ont été temporairement limitées.",
    securityAdvice: "Si vous n'êtes pas à l'origine de ces tentatives, changez votre mot de passe depuis Kwetu Shop. Ne communiquez jamais votre mot de passe ni vos codes.",
  },
};

const en: Messages = {
  nav: {
    home: "Home",
    discover: "Discover",
    publish: "Sell",
    sellVideo: "Sell",
    messages: "Messages",
    cart: "Cart",
    profile: "Profile",
    wallet: "Wallet",
    company: "Company",
    notifications: "Notifications",
  },
  auth: {
    login: "Sign in",
    register: "Sign up",
    loginTitle: "Sign in",
    loginHint: "Access your wallet and shops",
    email: "Email",
    emailOptional: "Email (optional)",
    emailInvalid: "Invalid email",
    identifier: "Email or phone",
    phone: "Phone",
    phoneInvalid: "Invalid number for this country",
    phoneTaken: "This number is already in use",
    password: "Password",
    name: "Name",
    nameInvalid: "Enter your name (2 characters min.)",
    submit: "Sign in",
    submitting: "Signing in…",
    noAccount: "No account yet?",
    createAccount: "Create an account",
    welcome: "Welcome to Kwetu Shop",
    failed: "Sign-in failed",
    registerTitle: "Create an account",
    registerHint: "Required to buy and sell on Kwetu Shop",
    registerSubmit: "Sign up",
    registerSubmitting: "Creating…",
    hasAccount: "Already have an account?",
    welcomeTitle: "Account created!",
    welcomeLead: "Welcome to Kwetu Shop,",
    welcomeCta: "Discover ShopFeed",
    welcomeContinue: "Continue",
    welcomePhoneNote:
      "Remember to add your real WhatsApp number in your profile.",
    registerFailed: "Sign-up failed",
    accountDisabled: "Account disabled — prohibited content",
    forgotLink: "Forgot password?",
    forgotTitle: "Reset password",
    forgotHint: "Enter your email or phone to receive an OTP code",
    forgotOtpHint: "Verify the OTP code, then set a new password",
    sendOtp: "Send OTP code",
    sendingOtp: "Sending code…",
    otpSent: "If an account exists, the code was sent by WhatsApp and/or email.",
    otpCode: "OTP code",
    otpInvalid: "Invalid OTP code",
    otpExpired: "OTP expired — request a new code",
    otpValidFor: "Code valid for {time}",
    newPassword: "New password",
    confirmPassword: "Confirm password",
    passwordMismatch: "Passwords do not match",
    resetPassword: "Update password",
    resetting: "Updating…",
    resendOtp: "Send again",
    changeIdentifier: "Change email or phone",
    resetDone: "Password updated — sign in again",
    resetRequestFailed: "Could not send OTP",
    resetConfirmFailed: "Could not reset password",
    phoneTakenHelp: "This number already has an account. Recover it with OTP.",
    goForgotPassword: "Reset my password",
    birthDate: "Date of birth",
    birthDateHint: "As shown on your ID. Other users can’t see it.",
    birthDateInvalid: "Invalid date of birth",
    birthDateTitle: "Your date of birth",
    birthDateText:
      "It is required to use your account. Check it carefully: you won’t be able to change it yourself.",
    birthDateSave: "Save",
    birthDateSaving: "Saving…",
    birthDateFailed: "Could not save. Try again.",
    ageTooYoung: "You can’t use a Kwetu Shop account yet.",
    deleteMyData: "Delete my data",
    signOut: "Sign out",
    viaPhoneHint: "Number with the country code",
    viaEmailHint: "Sign in with your email",
    continueGoogle: "Continue with Google",
    continueFacebook: "Continue with Facebook",
    continueTiktok: "Continue with TikTok",
    socialHint: "Email already registered? Sign in with your email or number, then link the network in the app.",
    termsAcceptPrefix: "I accept the",
    termsShort: "Terms",
    termsRead: "Read",
    termsRequired: "Accept the Terms to create your account.",
    termsSheetTitle: "Kwetu Shop terms",
    termsTabTerms: "Terms",
    termsTabPrivacy: "Privacy",
    termsVersion: "Version {v} · updated {date}",
    termsFrenchOnly: "This text is available in French only.",
    termsAccept: "I have read and accept",
    termsAccepted: "Terms accepted",
    termsLoadFailed: "Text unavailable right now. You can read it on the {link} page.",
    termsSocialNotice: "By continuing with Google, Facebook or TikTok, you accept the {terms} and the {privacy}.",
    termsPrivacyLink: "Privacy Policy",
    termsFirstTitle: "Accept the Terms",
    termsUpdateTitle: "Our Terms have changed",
    termsFirstText: "To keep using Kwetu Shop, read and accept the Terms of Use (version {v} of {date}).",
    termsUpdateText: "A new version of the Terms of Use is in force (version {v} of {date}). Read and accept it to keep using Kwetu Shop.",
    termsReadAction: "Read the Terms",
    termsAcceptNow: "I accept",
    termsAccepting: "Saving…",
    termsOutdated: "The Terms have just been updated: read the latest version.",
    termsAcceptFailed: "Could not save. Try again.",
    socialNotLinked: "This email already has a Kwetu Shop account: sign in with your email or number. You can link {provider} in the app (Settings → Connected accounts).",
    socialUnavailable: "{provider} sign-in is unavailable right now.",
    socialFailed: "Couldn’t sign in with {provider}. Try again.",
    or: "or",
    countrySearch: "Country or code",
    closeList: "Close the list",
    noCountry: "No country",
    chooseCountry: "Choose the country",
    phoneDigits: "{n} digits",
    phoneTooShort: "A {country} number needs {n} digits.",
    withZero: "with the 0",
    withoutZero: "without the 0",
    emailPlaceholder: "e.g.  you@mail.com",
    passwordRequired: "Enter your password.",
    showPassword: "Show password",
    hidePassword: "Hide password",
    loginWelcome: "Access your account and enjoy a unique shopping experience.",
    termsNetworkNotice: "By continuing with a social account, you accept the {terms} and the {privacy}.",
    phoneNumber: "Phone number",
    contactRequired: "Enter your phone number or email.",
    contactHint: "Phone, email or both: one is enough.",
    contactHintEmailOnly: "No number: temporary WhatsApp ({dial}…), not for signing in. Replace it in your profile.",
    registerHeading: "Create your account",
    registerLead: "Join Kwetu Shop in 1 minute",
    namePlaceholder: "First and last name",
    passwordMinPlaceholder: "At least {n} characters",
    passwordShort: "The password must have at least {n} characters.",
    pwTooShort: "Too short · {n} characters min.",
    pwWeak: "Weak password",
    pwFair: "Fair password",
    pwGood: "Good password",
    pwStrong: "Strong password",
    pwTip: "add {what}",
    pwTipCase: "capital letters",
    pwTipDigit: "numbers",
    pwTipSymbol: "a symbol",
  },
  media: {
    nsfwRejected: "Media rejected — explicit sexual content is not allowed",
    moderationUnavailable: "Moderation unavailable — try again later",
  },
  settings: {
    appearance: "Appearance",
    appearanceHint: "App theme and language",
    languageAndTheme: "Language and theme",
    language: "Language",
    languageHint: "French, English or Portuguese",
    theme: "Theme",
    themeHint: "Light or dark",
    themeLight: "Light",
    themeDark: "Dark",
    languageUpdated: "Language: English",
    themeUpdated: "Theme saved",
    logout: "Sign out",
    privacy: "Privacy",
    terms: "Terms",
    deleteAccount: "Delete my account and data",
    helpVendor: "Seller help",
    shiprewards: "ShopRewards program",
  },
  hours: {
    title: "Shop hours",
    hint: "Optional. Set working days and open/close times, or stay always available. Buyers see this on their orders.",
    always: "Always available",
    scheduled: "Days and hours",
    start: "Opens",
    end: "Closes",
    days: "Open days",
    closeAt: "Closes",
    openDays: "Days",
    saved: "Hours saved",
    saveFailed: "Could not save",
    shop: "Shop",
    d0: "Sun",
    d1: "Mon",
    d2: "Tue",
    d3: "Wed",
    d4: "Thu",
    d5: "Fri",
    d6: "Sat",
  },
  common: {
    back: "Back",
    close: "Close",
    loading: "Loading",
    cancel: "Cancel",
    save: "Save",
    next: "Next",
    see: "View",
    copyImpossible: "Could not copy",
    kinshasa: "Kinshasa",
  },
  feed: {
    tabFollowing: "Following",
    tabForYou: "For you",
    tabWanted: "Wanted",
    loginToFollowTitle: "Sign in to see who you follow",
    loginToFollowHint:
      "Follow shops, like, buy or share — it all shows up here.",
    emptyFollowingTitle: "Nothing in Following yet",
    emptyFollowingHint:
      "Here: updates from shops you follow, plus your likes, purchases, deliveries and shares.",
    exploreForYou: "Explore For you",
    emptyForYouTitle: "No listings yet",
    emptyForYouHint: "Be the first to post on Kwetu Shop",
    moneyProtected: "Money protected",
    like: "Like",
    msg: "Msg",
    comments: "Comments",
    commentsTitle: "Comments",
    commentPlaceholder: "Write a comment…",
    commentEmpty: "Be the first to comment",
    commentFailed: "Could not comment",
    commentSend: "Send",
    share: "Share",
    messageSeller: "Message seller",
    likeFailed: "Could not like",
    favAdd: "Add to favourites",
    favRemove: "Remove from favourites",
    favFailed: "Favourite not saved. Try again.",
    conversationFailed: "Could not open conversation",
    newListing: "New",
    reviews: "reviews",
  },
  discover: {
    searchPlaceholder: "Search a product, seller…",
    categoriesHeading: "Categories",
    trendsHeading: "Trending in Kinshasa",
    featuredHeading: "Featured",
    videoHeading: "Videos and sound",
    budgetHeading: "Budget picks",
    resultsHeading: "All products",
    searchHeading: "Results",
    emptyResults: "No results",
    nearMe: "Near me",
    challengeHeading: "Challenge of the day",
    challengeMission: "Mission",
    challengePulse: "Right now",
    storiesHeading: "Partner stories",
    storySponsored: "Sponsored",
    storyClose: "Close stories",
    storyNext: "Next story",
    storyAuto: "Autoplay",
    storyPaused: "Paused",
    storyHelp: "Swipe ← → to change · hold to pause",
    storyHelpDesktop: "← → to change · hold click to pause · Esc to close",
    storyNoticeTitle: "Autoplay",
    storyNoticeText: "Partner stories play on their own and loop, like WhatsApp statuses or Facebook stories. Video sound is on.",
    storyNoticeOk: "Got it",
    storyCtaProduct: "View product",
    storyCtaDiscover: "Discover",
    storyCtaLink: "Open link",
    storySoundOn: "Turn sound on",
    storySoundOff: "Mute",
    storyOpen: "View story",
    storyBadge: "Sponsored",
    challengeJoin: "I take it on",
    challengeJoinPlus: "+1 I take it on",
    challengeJoined: "Joined",
    participants: "participant",
    participantsOther: "participants",
    seeAll: "See all",
    featured: "Featured",
    videoOfMoment: "Video of the moment",
    views: "views",
    popularHeading: "Popular categories",
    dealsHeading: "Best deals",
  },
  shop: {
    notFound: "Shop not found",
    backToFeed: "Back to feed",
    ref: "ref.",
    productOne: "product",
    productOther: "products",
    contactUnpublished: "Contact not published",
    seeAddress: "See address",
    copyLink: "Copy link",
    share: "Share",
    qr: "QR code",
    qrHint: "Stick it on the wall. A scan opens the shop and its catalog.",
    shareQr: "Share the code",
    verifiedTitle: "VERIFIED SHOP",
    unverifiedTitle: "UNVERIFIED SHOP",
    unverifiedWarn: "This shop has not been verified by Kwetu Shop yet. Be careful before paying.",
    topBadge: "Top sales · Great discounts",
    salesOne: "sale",
    salesOther: "sales",
    promoOne: "item on sale",
    promoOther: "items on sale",
    starsAria: "stars out of 5",
    verifiedShort: "Seller identity verified by Kwetu Shop",
    unverifiedShort: "Unverified shop",
    posterScan: "Scan me!",
    posterBadgeVerified: "SHOP VERIFIED BY KWETU SHOP",
    posterBadge: "SHOP ON KWETU SHOP",
    posterPitch: "Discover the shop, its prices and new arrivals on video.",
    posterStep1: "Open the camera",
    posterStep2: "Point at the code",
    posterStep3: "Order on Kwetu Shop",
    posterSlogan: "“Creativity becomes opportunity.”",
    posterPrint: "Print / PDF",
    posterPdf: "Download PDF",
    posterImage: "Image",
    posterHint: "A4 poster for your shop: one scan opens the catalog.",
    message: "Message",
    logo: "Shop logo",
    logoHint: "Square image — shown wherever the shop name appears",
    logoSaved: "Logo saved",
    changeLogo: "Change logo",
    currency: "Currency",
    currencyHint: "Display currency for this shop",
    linkCopied: "Shop link copied",
    coordinates: "Coordinates",
    openInMaps: "Open in Maps →",
    searchPlaceholder: "Search a product…",
    filterAll: "All",
    emptyTitle: "No products",
    emptyFilter: "No results for this filter",
    emptyNone: "This shop has no active listings yet",
    interestedIn: "Hi, I'm interested in",
    messageFailed: "Could not send message",
    discoverShop: "Discover",
    seeShop: "View shop",
    seeMore: "See more",
    seeLess: "See less",
  },
  product: {
    payFromWallet: "Pay from prepaid balance",
    likes: "likes",
    comments: "comments",
    commentAria: "Comments",
    color: "Color",
    size: "Size",
    sold: "Sold out",
    unavailable: "Unavailable",
    addToCart: "Add to cart",
    adding: "Adding…",
    added: "Added",
    statViews: "views",
    statLikes: "likes",
    statReviews: "reviews",
    statSold: "sold",
    inStock: "In stock",
    outOfStock: "Out of stock",
    stockLeftOne: "{n} left",
    stockLeftOther: "{n} left",
    soldProtectedOne: "{n} already sold · payment protected by Kwetu Shop",
    soldProtectedOther: "{n} already sold · payment protected by Kwetu Shop",
    protectedUntil: "Payment protected by Kwetu Shop until delivery",
    shopNews: "New in this shop",
    seeAll: "See all",
    newBadge: "New",
    payNow: "Pay now",
    processing: "Processing…",
    contactSeller: "Contact seller",
    likeAria: "Like",
    messageAria: "Message seller",
    insufficientTitle: "Insufficient balance",
    topUpCta: "Top up my wallet",
    onShipShop: "on Kwetu Shop",
    manageOwn: "Your product",
    edit: "Edit",
    archive: "Archive",
    republish: "Republish",
    delete: "Delete",
    editTitle: "Edit product",
    save: "Save",
    cancel: "Cancel",
    archived: "Product archived",
    republished: "Product republished",
    deleted: "Product deleted",
    updated: "Product updated",
    deleteConfirm: "Permanently delete this product?",
    deleteBlocked: "Linked to a payment — archive it instead",
  },
  buy: {
    cta: "Buy",
    payPhone: "Pay with phone",
    loginTitle: "Sign in to buy",
    loginHint: "Stay on this video — you’ll come right back.",
    phoneRequired: "Add a phone number with country code",
    gpsRequired: "Share GPS to deliver here",
    payFailed: "Purchase failed",
    buyOk: "Paid and held — seller is paid when you receive",
    realVideo: "Video of the real item",
    needMore: "You need",
    topUpHint: "Top up here, without leaving checkout.",
    heldLine: "You pay. We hold. Seller is paid when you receive.",
    confirmUssd: "I confirmed on my phone",
    topUpFailed: "Top-up failed",
    topUpOk: "Wallet topped up",
    held: "Paid and held",
    onTheWay: "On the way",
    readyPickup: "Ready for pickup",
    sellerPaid: "Received, seller paid",
    receipt: "Order receipt",
    receiptHint: "Keep it or share it: A4 PDF or image.",
    firstSaleHint: "First sale: scan the QR and hand over the parcel.",
    zoomHint: "Pinch or double-tap to zoom",
    zoomOpen: "Enlarge photo",
    zoomClose: "Close zoom",
    stock: "Stock",
    addCart: "Add to cart",
    viewProduct: "View product",
    chat: "Chat",
    reserve: "Reserve",
    bagOnly: "Add to bag only",
    soldOut: "Out of stock",
    reserved: "Reservation requested: the seller will confirm",
    reserveMessage: "Hello, I would like to reserve",
    addedCart: "In your cart — pay in 1 tap",
    keepScrolling: "Keep scrolling",
    shopQr: "This shop’s QR",
    qrUntilLast:
      "Each item has its own QR. When this shop hands it over, that QR ends and only that product is paid after confirmation.",
    pickItem: "Which item are you handing over?",
    goCart: "Go to cart",
    payUseCart: "Only this item is paid here: your cart stays as it is",
    ownItem: "This is your own item: you can't buy it with this account.",
    managedItem:
      "You manage this shop: this will be a real order, paid from your wallet.",
    alreadyInCart: "Already in your cart",
  },
  cart: {
    title: "Cart",
    guestHint: "Sign in to see your cart",
    itemOne: "item",
    itemOther: "items",
    empty: "Your cart is empty",
    discover: "Discover",
    unavailable: "No longer available",
    confirmPurchase: "Confirm purchase",
    cancelCart: "Clear cart",
    payOnly: "Pay for this item only",
    payWholeCart: "Pay for the whole cart",
    payingOnly: "You are paying for one item. The others stay in your cart.",
    removeAria: "Remove from cart",
    payWithDelivery: "Pay with delivery",
    payAtShop: "Pay for shop pickup",
    payItems: "Pay for the items",
    removeOwn: "Remove your own item to pay",
    perShopQr: "Each shop only gets its items — one QR to scan.",
    insufficient: "Insufficient balance — top up your wallet",
  },
  share: {
    aria: "Share",
    copyLink: "Copy link",
    moreApps: "More apps",
    copied: "Kwetu Shop link copied",
    copyFailed: "Could not copy",
  },
  follow: {
    follow: "Follow",
    following: "Following",
    subscribe: "Subscribe",
    subscribed: "Subscribed",
    failed: "Could not follow",
  },
  categories: {
    Tech: "Tech",
    Mode: "Fashion",
    Vêtements: "Clothing",
    Chaussures: "Shoes",
    "Sacs & bijoux": "Bags & jewellery",
    Aliment: "Food",
    Coiffure: "Hair",
    Maison: "Home",
    Gaming: "Gaming",
    Beauté: "Beauty & care",
    Parfum: "Perfume",
    Savon: "Soap",
    Lotion: "Lotion",
    Santé: "Health",
    Auto: "Auto",
    Livres: "Books",
    Sport: "Sports",
  },
  messages: {
    title: "Messages",
    empty: "No conversations yet. Open a shop and tap the Messages icon.",
    emptyHint: "To write to a new seller, open their shop.",
    urgent: "Urgent",
    writePlaceholder: "Write a message…",
    ackPlaceholder: "Reply to acknowledge the urgent alert…",
    guestHint: "Sign in to see your messages",
  },
  notifications: {
    title: "Notifications",
    empty: "No messages yet",
    refresh: "Refresh",
    seeAll: "See all messages",
    hint: "New messages — auto-refresh every 25s",
    noPreview: "New conversation",
    tabMessages: "Messages",
    tabComments: "Comments",
    commentsEmpty: "No comments on your products",
    commentsHint: "Unread messages and comments",
    tabAlerts: "Alerts",
    inProgress: "In progress",
    all: "All",
    unread: "Unread",
    markAllRead: "Mark all as read",
    remove: "Delete",
    alertsEmpty: "No alerts yet",
    unreadEmpty: "Nothing unread",
    settings: "Notification settings",
    loadMore: "Show more",
    catOrders: "Orders",
    catMessages: "Messages",
    catShops: "Shops",
    catPromotions: "Deals",
    catReco: "For you",
    catSecurity: "Security",
  },
  notifPrefs: {
    title: "Notifications",
    intro: "Choose what is sent to your phone. Alerts always stay in the bell.",
    sectionPhone: "Phone",
    all: "All notifications",
    allHint: "Account security alerts always stay on",
    sectionCategories: "Categories",
    messages: "Messages",
    messagesHint: "New messages, negotiations and ShopDeal",
    orders: "Orders & payments",
    ordersHint: "New order, payment, refund",
    delivery: "Delivery",
    deliveryHint: "Courier assigned, on the way, nearby, arrived",
    followedShops: "Followed shops",
    followedShopsHint: "New products, lives and events",
    promotions: "Promotions",
    promotionsHint: "Price drops and shop offers",
    sponsored: "Sponsored content",
    sponsoredHint: "Shop Boost campaigns (always labelled “Sponsored”)",
    recommendations: "Recommendations",
    recommendationsHint: "Products and shops you may like",
    shopStreak: "ShopStreak",
    shopStreakHint: "Streak reminders and missions",
    security: "Security",
    securityHint: "Sign-ins and account changes: always sent",
    sectionPrivacy: "Privacy",
    messagePreview: "Message preview",
    messagePreviewHint: "Show the message text in the notification",
    sectionQuiet: "Pace",
    quietHours: "Quiet hours",
    quietHint: "Non-urgent alerts wait until the end of this window. Messages, orders, delivery and security always go through.",
    from: "From",
    to: "To",
    dailyLimit: "Daily limit",
    dailyLimitHint: "Maximum non-urgent alerts per 24 h",
    saved: "Preferences saved",
    saveError: "Could not save",
    appHint: "Push notifications arrive in the Kwetu Shop app (Android / iOS).",
  },
  wallet: {
    title: "My wallet",
    guestHint: "Sign in to manage your balance",
    topUpSimulated: "Top up",
    modeDeposit: "Deposit",
    modeDepositSub: "Add money",
    modeWithdraw: "Withdraw",
    modeWithdrawSub: "To Mobile Money",
    history: "History",
    emptyHistory: "No transactions",
    currency: "Currency",
    amount: "Amount",
    tabMe: "Me",
    tabSomeone: "Someone",
    payHint:
      "You pay Kwetu Shop on your network. The recipient gets Kwetu Shop e-money — one balance, whether Airtel, Orange or Vodacom.",
    searchRecipient: "Name, shop or number",
    youRecharge: "You are topping up",
    myNumbers: "My e-money numbers",
    saveNumbers: "Save numbers",
    sendPay: "Pay with CinetPay",
    confirmPay: "Check payment",
    ussdHint:
      "The CinetPay checkout confirms the payment. Kwetu Shop credits the wallet after that.",
    forYou: "for you",
    vodacom: "Vodacom M-Pesa",
    orange: "Orange Money",
    airtel: "Airtel Money",
    emoneyPhone: "Your number on this network",
    card: "Visa / Mastercard card",
    cardPhone: "Your phone number (required for card)",
    qrHint: "Scan this code with a phone to pay.",
    fromBalance: "Kwetu Shop balance",
    sendFromBalance: "Send from my balance",
    balanceHint:
      "No network: Kwetu Shop debits your balance and credits the recipient.",
    transferOk: "Transfer complete",
    verifyState: "Check status",
    connectionLost:
      "Connection lost — checking the payment, not sending again.",
    expiredPay: "Timed out — start a new request.",
    txnRefund: "Refund",
    txnPurchase: "Purchase",
    txnReceived: "Received",
    txnSent: "Sent",
    txnAdjustment: "Adjustment",
    heldChip: "Funds held",
  },
  shopExtra: {
    followerOne: "follower",
    followerOther: "followers",
  },
  wanted: {
    tab: "Wanted",
    title: "Looking for",
    empty: "No open requests. Post what you need.",
    budget: "Max budget",
    newShop: "New / shop",
    used: "Used",
    publishWanted: "I’m looking",
    publishSell: "Sell",
    publishChooser: "What do you want to do?",
    iHaveIt: "I have this",
    accept: "Accept and add to cart",
    accepted: "Offer accepted — open the cart to pay",
    contact: "Message",
    myRequests: "My requests",
    alreadyInShop: "Already in shops",
    guestHint: "Sign in to post a request",
    overBudget: "Over budget",
    addProduct: "Add another product",
    removeProduct: "Remove",
    productN: "Product",
    publishMany: "Publish requests",
  },
  montage: {
    title: "Edit",
    hint: "The file stays in the browser until you publish. Only the product’s 1-minute clip is saved — the original is discarded. Product video audio is muted.",
    music: "Music / sound",
    none: "No music",
    analyze: "Detect objects",
    analyzing: "Analyzing…",
    blur: "Hide object",
    stampLogo: "Stamp logo",
    stampPrice: "Stamp price",
    addText: "Add text",
    textPrompt: "Text to show on the image",
    textPlaceholder: "Your text…",
    needPrice: "Set the product price first",
    deleteOverlay: "Delete element",
    resizeOverlay: "Resize",
    overlayHint: "Drag to move · corner to resize · zoom to crop the logo",
    cropZoom: "Crop",
    eraser: "Eraser",
    apply: "Apply",
    skip: "Skip",
    needLogo: "Add your shop logo first",
    noSuggestions: "Nothing detected — sample the background then erase",
    importDevice: "Import music or video",
    importing: "Importing…",
    maxOneMinute: "1 minute on the product",
    clipWindow: "Clip (1 min)",
    clipPlay: "Play clip",
    clipPause: "Pause",
    clipHint: "Drag to choose which minute plays. Listen before publishing.",
    cutImage: "Image with sound",
    cutMontage: "Montage with sound",
    cutSilent: "No sound",
    excerpt: "Montage excerpt",
    importOk: "Sound imported — pick 1 minute",
    undo: "Undo",
    pickColor: "Eyedropper (background color)",
    brush: "Eraser size",
    reset: "Original image",
    select: "Select",
    autoFill: "Auto fill (nearby pixels)",
    searchOnline: "Find a sound online",
    search: "Search",
    searchPlaceholder: "e.g. rumba, jazz, news…",
    searching: "Searching…",
    searchEmpty: "No public-domain sound found — try another title",
    searchHint:
      "Type a title or vibe — we’ll suggest free sounds you can try right away.",
    tempOnly: "Temporary — deleted after publishing",
    fetchOnline: "Use this sound",
    slidesTitle: "Images over 1 minute",
    slidesHint:
      "Up to 12 images play across the soundtrack minute. Fewer images stay longer. Pick each frame’s motion.",
    changeMotion: "Motion",
    motionZoomIn: "Zoom in",
    motionZoomOut: "Zoom out",
    motionPanLeft: "Pan left",
    motionPanRight: "Pan right",
    motionPanUp: "Pan up",
    optional: "Optional",
    openHint: "Music, motion and edits — view details",
    needMedia: "Add images or a video first",
    activeSound: "Sound",
    activeMotion: "Motion",
    done: "Done",
  },
  publish: {
    titleProduct: "Title (product)",
    titlePlaceholder: "iPhone 15 Pro Max 256GB",
    shop: "Shop",
    media: "Images / videos",
    category: "Category",
    categoryHint:
      "Tap a category — that’s where buyers look for this kind of item.",
    moreOptions: "Size and color",
    moreOptionsHint:
      "Help buyers pick the right variant — clearer options, more sales.",
    colors: "Colors",
    colorsHint: "Pick the shades you offer for this item.",
    sizes: "Sizes",
    sizesHint: "Clothing or shoe sizes — tick what you have in stock.",
    sizesClothing: "Clothing",
    sizesShoes: "Shoes",
    sizesBed: "Bed and linen (cm)",
    optionsSelected: "selected",
  },
  orderStatus: {
    PAID: "Paid and held",
    ASSIGNED: "Courier assigned",
    FULFILLING: "Preparing",
    OUT_FOR_DELIVERY: "On the way",
    READY_FOR_PICKUP: "Ready for pickup",
    AWAITING_CONFIRM: "Receipt to confirm",
    PICKED_UP: "Picked up",
    DELIVERED: "Delivered",
    FAILED: "Failed",
    REFUNDED: "Refunded",
    CANCELLED: "Cancelled",
    COURIER_TO_SHOP: "Courier heading to the shop",
    COLLECTED: "Parcel collected",
    NEAR: "Courier nearby",
    ARRIVED: "Courier has arrived",
    RETURNED: "Returned to the shop",
    OTHER: "In progress",
  },
  tickets: {
    events: "Events",
    myTickets: "My tickets",
    buy: "Buy",
    nonRefundable:
      "Non-refundable, except an approved request or event cancellation.",
    acceptPolicy: "I accept the non-refundable policy",
    soldOut: "Sold out",
    requestRefund: "Request a refund",
    showQr: "Access QR",
    access: "Show this QR at the door",
  },
  push: {
    newOrderTitle: "New order",
    newOrderPickup: "in-store pickup",
    newOrderDelivery: "to prepare for delivery",
    someClient: "A customer",
    newMessage: "New message",
  },
  notices: {
    hostFallback: "The host",
    viewerFallback: "A viewer",
    followerFallback: "A follower",
    guestFallback: "A guest",
    creatorFallback: "A creator",
    memberFallback: "A member",
    liveOnStageTitle: "You’re on stage",
    liveOnStageBody: "The host brought you on stage.",
    liveStageAcceptedBody: "The host accepted your request — camera and mic are on.",
    liveStageNoFloorBody: "On stage — raise your hand to ask to speak.",
    liveInviteTitle: "Stage invitation",
    liveInviteBody: "{name} invites you on stage — accept in the room.",
    liveInviteDeclinedTitle: "Invitation declined",
    liveInviteDeclinedBody: "{name} declined the stage invitation.",
    liveGuestAcceptedTitle: "Guest on stage",
    liveGuestAcceptedBody: "{name} accepted and is joining the live.",
    liveJoinRequestTitle: "Request to join the live",
    liveJoinRequestBody: "{name} wants to join your stage",
    liveHandRaisedTitle: "Hand raised",
    liveHandRaisedBody: "{name} is asking to speak.",
    liveFloorGrantedTitle: "You can speak",
    liveFloorGrantedBody: "The host gave you the floor — you can speak now.",
    liveFloorRevokedTitle: "Floor taken back",
    liveFloorRevokedBody: "The host took the floor back — raise your hand to ask again.",
    liveRequestDeclinedTitle: "Request declined",
    liveRequestDeclinedBody: "The host didn’t accept your request to join.",
    liveStartedTitle: "{name} is live",
    liveStartedBody: "Join the live shopping now.",
    liveCustomBody: "{title}",
    wantedOfferTitle: "New offer on your request",
    wantedOfferBody: "{name} replied to “{title}”.",
    receiptConfirmTitle: "Confirm receipt",
    receiptConfirmBody: "{shop} · {product} was scanned. Confirm receipt to close the order.",
    courierNearTitle: "Courier less than 100 m away",
    courierNearBody: "Your courier {courier} is nearby. Get ready to receive {product}.",
    shipdealPrivateTitle: "Private ShopDeal",
    shipdealPrivateBody: "Personal offer at {money}. This link is reserved for you.",
    shipdealSentTitle: "ShopDeal sent",
    shipdealSentBody: "Your offer at {money} has been sent.",
    shipdealPaidTitle: "ShopDeal paid",
    shipdealPaidBody: "Payment confirmed · {money}",
    shipdealCancelledTitle: "ShopDeal cancelled",
    shipdealCancelledBody: "The seller cancelled the offer. The link is no longer valid.",
    shipdealCounterTitle: "Counter-offer received",
    shipdealNewOfferTitle: "New ShopDeal offer",
    shipdealProposalBody: "Offer at {money}",
    shipdealRejectedTitle: "ShopDeal declined",
    shipdealRejectedBody: "The private offer was declined.",
    preorderPaidTitle: "Pre-order confirmed",
    preorderPaidBody: "{product} · {money} paid. Estimated availability: {eta}.",
    preorderNewTitle: "New paid pre-order",
    preorderNewBody: "{buyer} paid for {qty} × {product} ({money}). {net} is already in your wallet to prepare the order.",
    preorderSupplyTitle: "Restocking started",
    preorderSupplyBody: "The shop is getting {product}. Estimated date: {eta}.",
    preorderDelayTitle: "New estimated date",
    preorderDelayBody: "{product}: restocking is delayed. New estimated date: {eta}. {reason}",
    preorderPartialTitle: "Partly received",
    preorderPartialBody: "{product}: {got} of {qty} units received for you.",
    preorderReceivedTitle: "Product received in store",
    preorderReceivedBody: "{product} has arrived. The shop is checking your parcel.",
    preorderReadyTitle: "Your parcel is ready",
    preorderReadyBody: "{product}: choose in-store pickup or delivery.",
    preorderPickupTitle: "In-store pickup requested",
    preorderPickupBody: "{buyer} will pick up {product}.",
    preorderDeliveryRequestTitle: "Delivery requested",
    preorderDeliveryRequestBody: "{buyer} requests delivery of {product}.",
    preorderFeeTitle: "Delivery fee to accept",
    preorderFeeBody: "{product}: delivery costs {money}. Accept to start the delivery.",
    preorderDeliveryPaidTitle: "Delivery paid",
    preorderDeliveryPaidBody: "{buyer} paid the delivery of {product} ({money}).",
    preorderCancelRequestTitle: "Cancellation requested",
    preorderCancelRequestBody: "{buyer} asks to cancel the pre-order for {product}.",
    preorderCancelRefusedTitle: "Cancellation declined",
    preorderCancelRefusedBody: "The shop is keeping your pre-order for {product}. {note}",
    preorderRefundedTitle: "Pre-order refunded",
    preorderRefundedBody: "{product}: {money} refunded to your balance.",
    preorderUnavailableTitle: "Product unavailable",
    preorderUnavailableBody: "{product} cannot be obtained. {money} refunded to your balance.",
    preorderRefundPendingTitle: "Pre-order cancelled · refund pending",
    preorderRefundPendingBody: "{product}: the shop must return the advance it received by {deadline}. You will be refunded {money} automatically.",
    preorderRefundDueTitle: "Advance to return by {deadline}",
    preorderRefundDueBody: "{product} cancelled: you need {net} in your wallet by {deadline} to refund {buyer}. Withdrawals and new pre-orders are blocked until then; otherwise your shops will be suspended.",
    preorderRefundOverdueTitle: "Refund still pending",
    preorderRefundOverdueBody: "{product}: the shop did not return the advance in time and has been suspended. You will be refunded {money} as soon as it does. Kwetu Shop support can help.",
    preorderSellerSuspendedTitle: "Shops suspended",
    preorderSellerSuspendedBody: "The advance for {product} was not returned in time: your shops are suspended. Top up your wallet with {net}: they will be reactivated as soon as {buyer} is refunded.",
    preorderShopReactivatedTitle: "Shops reactivated",
    preorderShopReactivatedBody: "{buyer} has been refunded for {product}: your shops are active again.",
    orderRefundDoneTitle: "You have been refunded {money}",
    orderRefundDoneBody: "{product}: the Kwetu Shop team approved your refund. {money} is on your balance.",
    orderRefundPendingTitle: "Refund approved · pending",
    orderRefundPendingBody: "{product}: {money} will be paid to you automatically as soon as the shop returns the sale money. It has until {deadline}.",
    orderRefundOverdueTitle: "Refund still pending",
    orderRefundOverdueBody: "{product}: the shop did not return the money in time and has been suspended. You will receive {money} as soon as it does. Kwetu Shop support can help.",
    orderRefundDueTitle: "{due} to return by {deadline}",
    orderRefundDueBody: "{product}: after a reported problem, the Kwetu Shop team approved the customer’s refund. You need {due} in your wallet by {deadline}. Withdrawals and transfers are blocked until then; otherwise your shops will be suspended.",
    orderRefundReclaimedTitle: "Sale refunded to the customer",
    orderRefundReclaimedBody: "{product}: after a reported problem, the Kwetu Shop team refunded the customer. {due} was taken back from your wallet, the amount you received for this sale.",
    orderRefundSuspendedTitle: "Shops suspended",
    orderRefundSuspendedBody: "The customer’s refund for {product} was not covered in time: your shops are suspended. Put {due} in your wallet: they will be reactivated as soon as the customer is refunded.",
    orderRefundReactivatedTitle: "Shops reactivated",
    orderRefundReactivatedBody: "The customer has been refunded for {product}: your shops are active again.",
    orderRefundShareTitle: "{due} taken back from your balance",
    orderRefundShareBody: "The order “{product}” was refunded to the customer: the amount you received for it was taken back.",
    securityTitle: "Security alert — sign-in attempts",
    securityEmailSubject: "Security alert — sign-in attempt on your Kwetu Shop account",
    securityIntro: "We detected several sign-in attempts with a wrong password on your account.",
    securityWhen: "Date and time: {when} (Africa/Kinshasa)",
    securityDevice: "Device: {device}",
    securityIp: "IP address: {ip}",
    securityLimited: "For your safety, password sign-ins have been temporarily limited.",
    securityAdvice: "If this wasn’t you, change your password in Kwetu Shop. Never share your password or your codes.",
  },
};

const pt: Messages = {
  nav: {
    home: "Início",
    discover: "Descobrir",
    publish: "Publicar",
    sellVideo: "Vender",
    messages: "Mensagens",
    cart: "Carrinho",
    profile: "Perfil",
    wallet: "Carteira",
    company: "Empresa",
    notifications: "Notificações",
  },
  auth: {
    login: "Entrar",
    register: "Registar",
    loginTitle: "Entrar",
    loginHint: "Aceda à carteira e às lojas",
    email: "E-mail",
    emailOptional: "E-mail (opcional)",
    emailInvalid: "E-mail inválido",
    identifier: "E-mail ou telemóvel",
    phone: "Telemóvel",
    phoneInvalid: "Número inválido para este país",
    phoneTaken: "Este número já está em uso",
    password: "Palavra-passe",
    name: "Nome",
    nameInvalid: "Indica o teu nome (mín. 2 caracteres)",
    submit: "Entrar",
    submitting: "A entrar…",
    noAccount: "Ainda não tem conta?",
    createAccount: "Criar conta",
    welcome: "Bem-vindo à Kwetu Shop",
    failed: "Não foi possível entrar",
    registerTitle: "Criar uma conta",
    registerHint: "Obrigatório para comprar e vender na Kwetu Shop",
    registerSubmit: "Registar",
    registerSubmitting: "A criar…",
    hasAccount: "Já tem conta?",
    welcomeTitle: "Conta criada!",
    welcomeLead: "Bem-vindo ao Kwetu Shop,",
    welcomeCta: "Descobrir o ShopFeed",
    welcomeContinue: "Continuar",
    welcomePhoneNote:
      "Não te esqueças de adicionar o teu número WhatsApp real no perfil.",
    registerFailed: "Não foi possível registar",
    accountDisabled: "Conta desativada — conteúdo proibido",
    forgotLink: "Esqueceu a palavra-passe?",
    forgotTitle: "Repor palavra-passe",
    forgotHint: "Use e-mail ou telemóvel para receber um código OTP",
    forgotOtpHint: "Valide o OTP e escolha uma nova palavra-passe",
    sendOtp: "Enviar código OTP",
    sendingOtp: "A enviar código…",
    otpSent: "Se existir uma conta, o código foi enviado por WhatsApp e/ou e-mail.",
    otpCode: "Código OTP",
    otpInvalid: "Código OTP inválido",
    otpExpired: "OTP expirado — peça um novo código",
    otpValidFor: "Código válido por {time}",
    newPassword: "Nova palavra-passe",
    confirmPassword: "Confirmar palavra-passe",
    passwordMismatch: "As palavras-passe não coincidem",
    resetPassword: "Atualizar palavra-passe",
    resetting: "A atualizar…",
    resendOtp: "Enviar novamente",
    changeIdentifier: "Mudar o e-mail ou o número",
    resetDone: "Palavra-passe atualizada — entre novamente",
    resetRequestFailed: "Não foi possível enviar o OTP",
    resetConfirmFailed: "Não foi possível repor a palavra-passe",
    phoneTakenHelp: "Este número já tem conta. Recupere com OTP.",
    goForgotPassword: "Repor palavra-passe",
    birthDate: "Data de nascimento",
    birthDateHint:
      "Como no teu documento de identidade. Os outros utilizadores não a veem.",
    birthDateInvalid: "Data de nascimento inválida",
    birthDateTitle: "A tua data de nascimento",
    birthDateText:
      "É obrigatória para usar a tua conta. Confirma-a bem: não poderás alterá-la depois.",
    birthDateSave: "Guardar",
    birthDateSaving: "A guardar…",
    birthDateFailed: "Não foi possível guardar. Tenta de novo.",
    ageTooYoung: "Ainda não podes usar uma conta Kwetu Shop.",
    deleteMyData: "Eliminar os meus dados",
    signOut: "Terminar sessão",
    viaPhoneHint: "Número com o indicativo do país",
    viaEmailHint: "Entrar com o teu e-mail",
    continueGoogle: "Continuar com Google",
    continueFacebook: "Continuar com Facebook",
    continueTiktok: "Continuar com TikTok",
    socialHint: "E-mail já registado? Entra com o teu e-mail ou número e depois liga a rede na app.",
    termsAcceptPrefix: "Aceito os",
    termsShort: "Termos",
    termsRead: "Ler",
    termsRequired: "Aceita os Termos para criar a conta.",
    termsSheetTitle: "Condições da Kwetu Shop",
    termsTabTerms: "Termos",
    termsTabPrivacy: "Privacidade",
    termsVersion: "Versão {v} · atualizada em {date}",
    termsFrenchOnly: "Este texto está disponível apenas em francês.",
    termsAccept: "Li e aceito",
    termsAccepted: "Termos aceites",
    termsLoadFailed: "Texto indisponível de momento. Podes lê-lo na página {link}.",
    termsSocialNotice: "Ao continuar com Google, Facebook ou TikTok, aceitas os {terms} e a {privacy}.",
    termsPrivacyLink: "Política de Privacidade",
    termsFirstTitle: "Aceita os Termos",
    termsUpdateTitle: "Os nossos Termos mudaram",
    termsFirstText: "Para continuares a usar a Kwetu Shop, lê e aceita os Termos de Utilização (versão {v} de {date}).",
    termsUpdateText: "Está em vigor uma nova versão dos Termos de Utilização (versão {v} de {date}). Lê-a e aceita-a para continuares a usar a Kwetu Shop.",
    termsReadAction: "Ler os Termos",
    termsAcceptNow: "Aceito",
    termsAccepting: "A guardar…",
    termsOutdated: "Os Termos acabaram de ser atualizados: lê a versão mais recente.",
    termsAcceptFailed: "Não foi possível guardar. Tenta novamente.",
    socialNotLinked: "Este e-mail já tem uma conta Kwetu Shop: entra com o teu e-mail ou número. Podes ligar {provider} na app (Definições → Contas ligadas).",
    socialUnavailable: "Entrada com {provider} indisponível de momento.",
    socialFailed: "Não foi possível entrar com {provider}. Tenta de novo.",
    or: "ou",
    countrySearch: "País ou indicativo",
    closeList: "Fechar a lista",
    noCountry: "Nenhum país",
    chooseCountry: "Escolher o país",
    phoneDigits: "{n} dígitos",
    phoneTooShort: "O número {country} deve ter {n} dígitos.",
    withZero: "com o 0",
    withoutZero: "sem o 0",
    emailPlaceholder: "ex.  tu@mail.com",
    passwordRequired: "Introduz a tua palavra-passe.",
    showPassword: "Mostrar a palavra-passe",
    hidePassword: "Ocultar a palavra-passe",
    loginWelcome: "Acede à tua conta e aproveita uma experiência de compras única.",
    termsNetworkNotice: "Ao continuar com uma rede social, aceitas os {terms} e a {privacy}.",
    phoneNumber: "Número de telefone",
    contactRequired: "Indica o teu número ou e-mail.",
    contactHint: "Telefone, e-mail ou ambos: basta um.",
    contactHintEmailOnly: "Sem número: WhatsApp provisório ({dial}…), não serve para entrar. Substitui-o no perfil.",
    registerHeading: "Cria a tua conta",
    registerLead: "Junta-te ao Kwetu Shop em 1 minuto",
    namePlaceholder: "Nome e apelido",
    passwordMinPlaceholder: "Mínimo {n} caracteres",
    passwordShort: "A palavra-passe deve ter pelo menos {n} caracteres.",
    pwTooShort: "Muito curta · mín. {n} caracteres",
    pwWeak: "Palavra-passe fraca",
    pwFair: "Palavra-passe média",
    pwGood: "Boa palavra-passe",
    pwStrong: "Palavra-passe forte",
    pwTip: "junta {what}",
    pwTipCase: "maiúsculas",
    pwTipDigit: "números",
    pwTipSymbol: "um símbolo",
  },
  media: {
    nsfwRejected: "Média recusado — conteúdo sexual explícito proibido",
    moderationUnavailable: "Moderação indisponível — tente mais tarde",
  },
  settings: {
    appearance: "Aparência",
    languageAndTheme: "Idioma e tema",
    appearanceHint: "Tema e idioma da aplicação",
    language: "Idioma",
    languageHint: "Francês, inglês ou português",
    theme: "Tema",
    themeHint: "Claro ou escuro",
    themeLight: "Claro",
    themeDark: "Escuro",
    languageUpdated: "Idioma: português",
    themeUpdated: "Tema guardado",
    logout: "Terminar sessão",
    privacy: "Privacidade",
    terms: "Termos",
    deleteAccount: "Eliminar a minha conta e os meus dados",
    helpVendor: "Ajuda do vendedor",
    shiprewards: "Programa ShopRewards",
  },
  hours: {
    title: "Horário da loja",
    hint: "Opcional. Indique os dias, a abertura e o fecho, ou fique sempre disponível. O cliente vê isto nas encomendas.",
    always: "Sempre disponível",
    scheduled: "Dias e horas",
    start: "Abertura",
    end: "Fecho",
    days: "Dias de abertura",
    closeAt: "Fecha",
    openDays: "Dias",
    saved: "Horário guardado",
    saveFailed: "Não foi possível guardar",
    shop: "Loja",
    d0: "Dom",
    d1: "Seg",
    d2: "Ter",
    d3: "Qua",
    d4: "Qui",
    d5: "Sex",
    d6: "Sáb",
  },
  common: {
    back: "Voltar",
    close: "Fechar",
    loading: "A carregar",
    cancel: "Cancelar",
    save: "Guardar",
    next: "Seguinte",
    see: "Ver",
    copyImpossible: "Não foi possível copiar",
    kinshasa: "Kinshasa",
  },
  feed: {
    tabFollowing: "A seguir",
    tabForYou: "Para ti",
    tabWanted: "Procuro",
    loginToFollowTitle: "Entre para ver quem segue",
    loginToFollowHint:
      "Siga lojas, goste, compre ou partilhe — tudo aparece aqui.",
    emptyFollowingTitle: "Nada em A seguir",
    emptyFollowingHint:
      "Aqui: novidades das lojas que segue, mais gostos, compras, entregas e partilhas.",
    exploreForYou: "Explorar Para ti",
    emptyForYouTitle: "Ainda sem anúncios",
    emptyForYouHint: "Seja o primeiro a publicar na Kwetu Shop",
    moneyProtected: "Dinheiro protegido",
    like: "Gosto",
    msg: "Msg",
    comments: "Comentários",
    commentsTitle: "Comentários",
    commentPlaceholder: "Escrever um comentário…",
    commentEmpty: "Seja o primeiro a comentar",
    commentFailed: "Não foi possível comentar",
    commentSend: "Enviar",
    share: "Partilhar",
    messageSeller: "Mensagem ao vendedor",
    likeFailed: "Não foi possível gostar",
    favAdd: "Adicionar aos favoritos",
    favRemove: "Remover dos favoritos",
    favFailed: "Favorito não guardado. Tenta de novo.",
    conversationFailed: "Não foi possível abrir a conversa",
    newListing: "Novo",
    reviews: "avaliações",
  },
  discover: {
    searchPlaceholder: "Pesquisar produto, vendedor…",
    categoriesHeading: "Categorias",
    trendsHeading: "Tendências em Kinshasa",
    featuredHeading: "Em destaque",
    videoHeading: "Videos e som",
    budgetHeading: "Pequeno preco",
    resultsHeading: "Todos os produtos",
    searchHeading: "Resultados",
    emptyResults: "Sem resultados",
    nearMe: "Perto de mim",
    challengeHeading: "Desafio do dia",
    challengeMission: "Missão",
    challengePulse: "Agora",
    storiesHeading: "Stories de parceiros",
    storySponsored: "Patrocinado",
    storyClose: "Fechar stories",
    storyNext: "Story seguinte",
    storyAuto: "Reprodução auto",
    storyPaused: "Em pausa",
    storyHelp: "Desliza ← → para mudar · mantém para pausar",
    storyHelpDesktop: "← → para mudar · mantém o clique para pausar · Esc para fechar",
    storyNoticeTitle: "Reprodução automática",
    storyNoticeText: "As stories de parceiros passam sozinhas e em ciclo, como os estados do WhatsApp ou as stories do Facebook. O som dos vídeos está ativado.",
    storyNoticeOk: "Entendi",
    storyCtaProduct: "Ver produto",
    storyCtaDiscover: "Descobrir",
    storyCtaLink: "Abrir link",
    storySoundOn: "Ativar som",
    storySoundOff: "Silenciar",
    storyOpen: "Ver story",
    storyBadge: "Patrocinado",
    challengeJoin: "Eu topo",
    challengeJoinPlus: "+1 Eu topo",
    challengeJoined: "Feito",
    participants: "participante",
    participantsOther: "participantes",
    seeAll: "Ver tudo",
    featured: "Em destaque",
    videoOfMoment: "Vídeo do momento",
    views: "visualizações",
    popularHeading: "Categorias populares",
    dealsHeading: "Melhores ofertas",
  },
  shop: {
    notFound: "Loja não encontrada",
    backToFeed: "Voltar ao feed",
    ref: "ref.",
    productOne: "produto",
    productOther: "produtos",
    contactUnpublished: "Contacto não publicado",
    seeAddress: "Ver morada",
    copyLink: "Copiar link",
    share: "Partilhar",
    qr: "Código QR",
    qrHint: "Cola-o na parede. Um scan abre a loja e o catálogo.",
    shareQr: "Partilhar o código",
    verifiedTitle: "LOJA VERIFICADA",
    unverifiedTitle: "LOJA NÃO VERIFICADA",
    unverifiedWarn: "Esta loja ainda não foi verificada pela Kwetu Shop. Tenha cuidado antes de pagar.",
    topBadge: "Top vendas · Grandes descontos",
    salesOne: "venda",
    salesOther: "vendas",
    promoOne: "artigo em promoção",
    promoOther: "artigos em promoção",
    starsAria: "estrelas em 5",
    verifiedShort: "Identidade do vendedor verificada pela Kwetu Shop",
    unverifiedShort: "Loja não verificada",
    posterScan: "Digitaliza-me!",
    posterBadgeVerified: "LOJA VERIFICADA PELA KWETU SHOP",
    posterBadge: "LOJA NA KWETU SHOP",
    posterPitch: "Descobre a loja, os preços e as novidades em vídeo.",
    posterStep1: "Abre a câmara",
    posterStep2: "Aponta para o código",
    posterStep3: "Encomenda na Kwetu Shop",
    posterSlogan: "«A criatividade torna-se oportunidade.»",
    posterPrint: "Imprimir / PDF",
    posterPdf: "Transferir PDF",
    posterImage: "Imagem",
    posterHint: "Cartaz A4 para a loja: um scan abre o catálogo.",
    message: "Mensagem",
    logo: "Logótipo da loja",
    logoHint: "Imagem quadrada — visível com o nome da loja",
    logoSaved: "Logótipo guardado",
    changeLogo: "Alterar logótipo",
    currency: "Moeda",
    currencyHint: "Moeda apresentada nesta loja",
    linkCopied: "Link da loja copiado",
    coordinates: "Coordenadas",
    openInMaps: "Abrir no Maps →",
    searchPlaceholder: "Pesquisar um produto…",
    filterAll: "Tudo",
    emptyTitle: "Sem produtos",
    emptyFilter: "Sem resultados para este filtro",
    emptyNone: "Esta loja ainda não tem anúncios ativos",
    interestedIn: "Olá, estou interessado em",
    messageFailed: "Não foi possível enviar a mensagem",
    discoverShop: "Descubra",
    seeShop: "Ver a loja",
    seeMore: "Ver mais",
    seeLess: "Ver menos",
  },
  product: {
    payFromWallet: "Pagamento a partir do saldo pré-pago",
    likes: "gostos",
    comments: "comentários",
    commentAria: "Comentários",
    color: "Cor",
    size: "Tamanho",
    sold: "Esgotado",
    unavailable: "Indisponível",
    addToCart: "Adicionar ao carrinho",
    adding: "A adicionar…",
    added: "Adicionado",
    statViews: "visualizações",
    statLikes: "gostos",
    statReviews: "avaliações",
    statSold: "vendidos",
    inStock: "Em stock",
    outOfStock: "Esgotado",
    stockLeftOne: "{n} restante",
    stockLeftOther: "{n} restantes",
    soldProtectedOne: "{n} já vendido · pagamento protegido pela Kwetu Shop",
    soldProtectedOther: "{n} já vendidos · pagamento protegido pela Kwetu Shop",
    protectedUntil: "Pagamento protegido pela Kwetu Shop até à receção",
    shopNews: "Novidades da loja",
    seeAll: "Ver tudo",
    newBadge: "Novo",
    payNow: "Pagar agora",
    processing: "A processar…",
    contactSeller: "Contactar o vendedor",
    likeAria: "Gostar",
    messageAria: "Mensagem ao vendedor",
    insufficientTitle: "Saldo insuficiente",
    topUpCta: "Carregar a carteira",
    onShipShop: "na Kwetu Shop",
    manageOwn: "O seu produto",
    edit: "Editar",
    archive: "Arquivar",
    republish: "Republicar",
    delete: "Eliminar",
    editTitle: "Editar produto",
    save: "Guardar",
    cancel: "Cancelar",
    archived: "Produto arquivado",
    republished: "Produto republicado",
    deleted: "Produto eliminado",
    updated: "Produto atualizado",
    deleteConfirm: "Eliminar definitivamente este produto?",
    deleteBlocked: "Ligado a um pagamento — arquive em vez disso",
  },
  buy: {
    cta: "Comprar",
    payPhone: "Pagar no telefone",
    loginTitle: "Entra para comprar",
    loginHint: "Ficas neste vídeo — voltas já a seguir.",
    phoneRequired: "Indica um número com indicativo",
    gpsRequired: "Partilha o GPS para entregar aqui",
    payFailed: "Compra impossível",
    buyOk: "Pago e bloqueado — o vendedor recebe quando confirmares",
    realVideo: "Vídeo do artigo real",
    needMore: "Precisas de",
    topUpHint: "Carrega aqui, sem sair da compra.",
    heldLine: "Pagas. Bloqueamos. O vendedor recebe quando confirmares.",
    confirmUssd: "Validei no telefone",
    topUpFailed: "Carregamento impossível",
    topUpOk: "Conta carregada",
    held: "Pago e bloqueado",
    onTheWay: "A caminho",
    readyPickup: "Pronto para retirar",
    sellerPaid: "Recebido, vendedor pago",
    receipt: "Recibo da encomenda",
    receiptHint: "Para guardar ou partilhar: PDF A4 ou imagem.",
    firstSaleHint: "Primeira venda: lê o QR e entrega o pacote.",
    zoomHint: "Aperta ou toca duas vezes para ampliar",
    zoomOpen: "Ampliar a foto",
    zoomClose: "Fechar o zoom",
    stock: "Stock",
    addCart: "Adicionar ao carrinho",
    viewProduct: "Ver produto",
    chat: "Conversar",
    reserve: "Reservar",
    bagOnly: "Só adicionar ao saco",
    soldOut: "Esgotado",
    reserved: "Reserva pedida: o vendedor vai confirmar",
    reserveMessage: "Olá, gostaria de reservar",
    addedCart: "No carrinho — pagas num toque",
    keepScrolling: "Continuar a ver",
    shopQr: "QR desta loja",
    qrUntilLast:
      "Cada artigo tem o seu QR. Quando esta loja o entrega, esse QR termina e só esse produto é pago após confirmação.",
    pickItem: "Qual artigo entregas agora?",
    goCart: "Ir ao carrinho",
    payUseCart: "Só este artigo é pago aqui: o seu carrinho fica como está",
    ownItem: "Este artigo é seu: não o pode comprar com esta conta.",
    managedItem:
      "Gere esta loja: esta compra será uma encomenda real, paga com a sua carteira.",
    alreadyInCart: "Já no carrinho",
  },
  cart: {
    title: "Carrinho",
    guestHint: "Entre para ver o seu carrinho",
    itemOne: "artigo",
    itemOther: "artigos",
    empty: "O seu carrinho está vazio",
    discover: "Descobrir",
    unavailable: "Já não disponível",
    confirmPurchase: "Confirmar compra",
    cancelCart: "Limpar carrinho",
    payOnly: "Pagar só este artigo",
    payWholeCart: "Pagar o carrinho todo",
    payingOnly: "Está a pagar um só artigo. Os outros ficam no carrinho.",
    removeAria: "Remover do carrinho",
    payWithDelivery: "Pagar com entrega",
    payAtShop: "Pagar e levantar na loja",
    payItems: "Pagar os artigos",
    removeOwn: "Remova o seu próprio artigo para pagar",
    perShopQr: "Cada loja recebe só os seus artigos — um QR para validar.",
    insufficient: "Saldo insuficiente — recarregue a sua carteira",
  },
  share: {
    aria: "Partilhar",
    copyLink: "Copiar link",
    moreApps: "Mais apps",
    copied: "Link Kwetu Shop copiado",
    copyFailed: "Não foi possível copiar",
  },
  follow: {
    follow: "Seguir",
    following: "A seguir",
    subscribe: "Subscrever",
    subscribed: "Subscrito",
    failed: "Não foi possível seguir",
  },
  categories: {
    Tech: "Tech",
    Mode: "Moda",
    Vêtements: "Roupa",
    Chaussures: "Calçado",
    "Sacs & bijoux": "Malas e joias",
    Aliment: "Alimentação",
    Coiffure: "Cabelo",
    Maison: "Casa",
    Gaming: "Gaming",
    Beauté: "Beleza e cuidados",
    Parfum: "Perfume",
    Savon: "Sabonete",
    Lotion: "Loção",
    Santé: "Saúde",
    Auto: "Auto",
    Livres: "Livros",
    Sport: "Desporto",
  },
  messages: {
    title: "Mensagens",
    empty: "Sem conversas. Abra uma loja e toque no ícone Mensagens.",
    emptyHint: "Para escrever a um novo vendedor, abra a loja.",
    urgent: "Urgente",
    writePlaceholder: "Escrever uma mensagem…",
    ackPlaceholder: "Responder para acusar a urgência…",
    guestHint: "Entre para ver as suas mensagens",
  },
  notifications: {
    title: "Notificações",
    empty: "Sem mensagens por agora",
    refresh: "Atualizar",
    seeAll: "Ver todas as mensagens",
    hint: "Novas mensagens — atualização automática a cada 25 s",
    noPreview: "Nova conversa",
    tabMessages: "Mensagens",
    tabComments: "Comentários",
    commentsEmpty: "Sem comentários nos seus produtos",
    commentsHint: "Mensagens e comentários não lidos",
    tabAlerts: "Alertas",
    inProgress: "Em curso",
    all: "Todas",
    unread: "Não lidas",
    markAllRead: "Marcar tudo como lido",
    remove: "Eliminar",
    alertsEmpty: "Ainda sem alertas",
    unreadEmpty: "Nada por ler",
    settings: "Definições de notificações",
    loadMore: "Ver mais",
    catOrders: "Encomendas",
    catMessages: "Mensagens",
    catShops: "Lojas",
    catPromotions: "Promoções",
    catReco: "Para si",
    catSecurity: "Segurança",
  },
  notifPrefs: {
    title: "Notificações",
    intro: "Escolha o que é enviado para o telemóvel. Os alertas ficam sempre no sino.",
    sectionPhone: "Telemóvel",
    all: "Todas as notificações",
    allHint: "A segurança da conta fica sempre ativa",
    sectionCategories: "Categorias",
    messages: "Mensagens",
    messagesHint: "Novas mensagens, negociações e ShopDeal",
    orders: "Encomendas e pagamentos",
    ordersHint: "Nova encomenda, pagamento, reembolso",
    delivery: "Entrega",
    deliveryHint: "Estafeta atribuído, a caminho, perto, chegou",
    followedShops: "Lojas seguidas",
    followedShopsHint: "Novos produtos, lives e eventos",
    promotions: "Promoções",
    promotionsHint: "Descidas de preço e ofertas das lojas",
    sponsored: "Conteúdo patrocinado",
    sponsoredHint: "Campanhas Boost das lojas (sempre marcadas «Patrocinado»)",
    recommendations: "Recomendações",
    recommendationsHint: "Produtos e lojas de que pode gostar",
    shopStreak: "ShopStreak",
    shopStreakHint: "Lembretes de série e missões",
    security: "Segurança",
    securityHint: "Inícios de sessão e alterações de conta: sempre enviados",
    sectionPrivacy: "Privacidade",
    messagePreview: "Pré-visualização das mensagens",
    messagePreviewHint: "Mostrar o texto da mensagem na notificação",
    sectionQuiet: "Ritmo",
    quietHours: "Horas de silêncio",
    quietHint: "Os alertas não urgentes esperam pelo fim deste período. Mensagens, encomendas, entrega e segurança passam sempre.",
    from: "De",
    to: "Até",
    dailyLimit: "Limite diário",
    dailyLimitHint: "Máximo de alertas não urgentes por 24 h",
    saved: "Preferências guardadas",
    saveError: "Não foi possível guardar",
    appHint: "As notificações push chegam à app Kwetu Shop (Android / iOS).",
  },
  wallet: {
    title: "A minha carteira",
    guestHint: "Entre para gerir o seu saldo",
    topUpSimulated: "Carregar",
    modeDeposit: "Depositar",
    modeDepositSub: "Adicionar dinheiro",
    modeWithdraw: "Levantar",
    modeWithdrawSub: "Para Mobile Money",
    history: "Histórico",
    emptyHistory: "Sem transações",
    currency: "Moeda",
    amount: "Montante",
    tabMe: "Eu",
    tabSomeone: "Alguém",
    payHint:
      "Paga a Kwetu Shop na sua rede. O beneficiário recebe e-money Kwetu Shop — um só saldo, Airtel, Orange ou Vodacom.",
    searchRecipient: "Nome, loja ou número",
    youRecharge: "Está a carregar",
    myNumbers: "Os meus números e-money",
    saveNumbers: "Guardar números",
    sendPay: "Pagar com CinetPay",
    confirmPay: "Verificar pagamento",
    ussdHint:
      "O guichê CinetPay confirma o pagamento. A Kwetu Shop credita a carteira em seguida.",
    forYou: "para si",
    vodacom: "Vodacom M-Pesa",
    orange: "Orange Money",
    airtel: "Airtel Money",
    emoneyPhone: "O seu número nesta rede",
    card: "Cartão Visa / Mastercard",
    cardPhone: "O seu número de telefone (exigido para o cartão)",
    qrHint: "Digitalize este código com um telefone para pagar.",
    fromBalance: "Saldo Kwetu Shop",
    sendFromBalance: "Enviar do meu saldo",
    balanceHint:
      "Sem rede: a Kwetu Shop debita o seu saldo e credita o beneficiário.",
    transferOk: "Transferência concluída",
    verifyState: "Verificar estado",
    connectionLost:
      "Ligação interrompida — a verificar o pagamento, sem reenviar.",
    expiredPay: "Prazo esgotado — inicie um novo pedido.",
    txnRefund: "Reembolso",
    txnPurchase: "Compra",
    txnReceived: "Recebido",
    txnSent: "Enviado",
    txnAdjustment: "Ajuste",
    heldChip: "Dinheiro bloqueado",
  },
  shopExtra: {
    followerOne: "seguidor",
    followerOther: "seguidores",
  },
  wanted: {
    tab: "Procuro",
    title: "Procuro",
    empty: "Nenhum pedido aberto. Publique o que procura.",
    budget: "Orçamento máx.",
    newShop: "Novo / loja",
    used: "Usado",
    publishWanted: "Procuro",
    publishSell: "Vender",
    publishChooser: "O que quer fazer?",
    iHaveIt: "Tenho isto",
    accept: "Aceitar e pôr no carrinho",
    accepted: "Oferta aceite — abra o carrinho para pagar",
    contact: "Escrever",
    myRequests: "Os meus pedidos",
    alreadyInShop: "Já nas lojas",
    guestHint: "Entre para publicar um pedido",
    overBudget: "Acima do orçamento",
    addProduct: "Adicionar outro produto",
    removeProduct: "Remover",
    productN: "Produto",
    publishMany: "Publicar os pedidos",
  },
  montage: {
    title: "Montagem",
    hint: "O ficheiro fica no navegador até publicar. Só o excerto de 1 minuto do produto é guardado — o original é apagado. Se o vídeo já tiver som, fica mudo.",
    music: "Música / som",
    none: "Sem música",
    analyze: "Detetar objetos",
    analyzing: "A analisar…",
    blur: "Ocultar objeto",
    stampLogo: "Carimbo do logótipo",
    stampPrice: "Carimbo do preço",
    addText: "Adicionar texto",
    textPrompt: "Texto a mostrar na imagem",
    textPlaceholder: "O seu texto…",
    needPrice: "Indique primeiro o preço do produto",
    deleteOverlay: "Eliminar elemento",
    resizeOverlay: "Redimensionar",
    overlayHint:
      "Arraste para mover · canto para redimensionar · zoom para recortar o logo",
    cropZoom: "Recortar",
    eraser: "Borracha",
    apply: "Aplicar",
    skip: "Saltar",
    needLogo: "Adicione primeiro o logótipo da loja",
    noSuggestions: "Nada detetado — escolha a cor de fundo e apague",
    importDevice: "Importar música ou vídeo",
    importing: "A importar…",
    maxOneMinute: "1 minuto no produto",
    clipWindow: "Excerto (1 min)",
    clipPlay: "Ouvir o excerto",
    clipPause: "Pausa",
    clipHint: "Arraste para escolher o minuto. Ouça antes de publicar.",
    cutImage: "Imagem com som",
    cutMontage: "Montagem com som",
    cutSilent: "Sem som",
    excerpt: "Excerto da montagem",
    importOk: "Som importado — escolha 1 minuto",
    undo: "Desfazer",
    pickColor: "Conta-gotas (cor de fundo)",
    brush: "Tamanho da borracha",
    reset: "Imagem original",
    select: "Selecionar",
    autoFill: "Fundo auto (pixels à volta)",
    searchOnline: "Encontrar um som online",
    search: "Procurar",
    searchPlaceholder: "Ex. rumba, jazz, notícias…",
    searching: "A procurar…",
    searchEmpty: "Nenhum som livre encontrado — tente outro título",
    searchHint:
      "Escreva um título ou estilo — sugerimos sons livres para experimentar já.",
    tempOnly: "Temporário — apagado após publicar",
    fetchOnline: "Usar este som",
    slidesTitle: "Imagens em 1 minuto",
    slidesHint:
      "Até 12 imagens percorrem o minuto de som. Poucas imagens ficam mais tempo. Escolha o movimento de cada vista.",
    changeMotion: "Animação",
    motionZoomIn: "Zoom in",
    motionZoomOut: "Zoom out",
    motionPanLeft: "Travelling esquerda",
    motionPanRight: "Travelling direita",
    motionPanUp: "Travelling cima",
    optional: "Opcional",
    openHint: "Música, animações e retoques — ver detalhes",
    needMedia: "Adicione primeiro imagens ou um vídeo",
    activeSound: "Som",
    activeMotion: "Movimento",
    done: "Concluído",
  },
  publish: {
    titleProduct: "Título (produto)",
    titlePlaceholder: "iPhone 15 Pro Max 256GB",
    shop: "Loja",
    media: "Imagens / vídeos",
    category: "Categoria",
    categoryHint:
      "Toque numa categoria — é aí que os compradores procuram este tipo de artigo.",
    moreOptions: "Tamanho e cor",
    moreOptionsHint:
      "Ajude os compradores a escolher a variante certa — opções claras, mais vendas.",
    colors: "Cores",
    colorsHint: "Escolha as tonalidades oferecidas para este artigo.",
    sizes: "Tamanhos",
    sizesHint: "Roupa ou calçado — marque o que tem em stock.",
    sizesClothing: "Roupa",
    sizesShoes: "Calçado",
    sizesBed: "Cama e lençóis (cm)",
    optionsSelected: "selecionado(s)",
  },
  orderStatus: {
    PAID: "Pago e bloqueado",
    ASSIGNED: "Estafeta atribuído",
    FULFILLING: "A preparar",
    OUT_FOR_DELIVERY: "A caminho",
    READY_FOR_PICKUP: "Pronto para retirar",
    AWAITING_CONFIRM: "Receção por confirmar",
    PICKED_UP: "Levantado",
    DELIVERED: "Entregue",
    FAILED: "Falhou",
    REFUNDED: "Reembolsado",
    CANCELLED: "Cancelado",
    COURIER_TO_SHOP: "Estafeta a caminho da loja",
    COLLECTED: "Encomenda recolhida",
    NEAR: "Estafeta perto",
    ARRIVED: "Estafeta chegou",
    RETURNED: "Devolvido à loja",
    OTHER: "Em curso",
  },
  tickets: {
    events: "Eventos",
    myTickets: "Os meus bilhetes",
    buy: "Comprar",
    nonRefundable:
      "Não reembolsável, salvo pedido aceite ou cancelamento do evento.",
    acceptPolicy: "Aceito a política de não reembolso",
    soldOut: "Esgotado",
    requestRefund: "Pedir reembolso",
    showQr: "QR de acesso",
    access: "Mostra este QR à entrada",
  },
  push: {
    newOrderTitle: "Nova encomenda",
    newOrderPickup: "levantamento na loja",
    newOrderDelivery: "a preparar para entrega",
    someClient: "Um cliente",
    newMessage: "Nova mensagem",
  },
  notices: {
    hostFallback: "O anfitrião",
    viewerFallback: "Um espectador",
    followerFallback: "Um seguidor",
    guestFallback: "Um convidado",
    creatorFallback: "Um criador",
    memberFallback: "Um membro",
    liveOnStageTitle: "Está em palco",
    liveOnStageBody: "O anfitrião levou-o ao palco do live.",
    liveStageAcceptedBody: "O anfitrião aceitou o seu pedido — câmara e microfone ativados.",
    liveStageNoFloorBody: "Em palco — levante a mão para pedir a palavra.",
    liveInviteTitle: "Convite para o palco",
    liveInviteBody: "{name} convida-o para o palco — aceite na sala.",
    liveInviteDeclinedTitle: "Convite recusado",
    liveInviteDeclinedBody: "{name} recusou o convite para o palco.",
    liveGuestAcceptedTitle: "Convidado em palco",
    liveGuestAcceptedBody: "{name} aceitou e está a entrar no live.",
    liveJoinRequestTitle: "Pedido para entrar no live",
    liveJoinRequestBody: "{name} quer entrar no seu palco",
    liveHandRaisedTitle: "Mão levantada",
    liveHandRaisedBody: "{name} pede a palavra.",
    liveFloorGrantedTitle: "Palavra concedida",
    liveFloorGrantedBody: "O anfitrião deu-lhe a palavra — já pode falar.",
    liveFloorRevokedTitle: "Palavra retirada",
    liveFloorRevokedBody: "O anfitrião retomou a palavra — levante a mão para pedir de novo.",
    liveRequestDeclinedTitle: "Pedido recusado",
    liveRequestDeclinedBody: "O anfitrião não aceitou o seu pedido para entrar.",
    liveStartedTitle: "{name} está em direto",
    liveStartedBody: "Junte-se ao live shopping agora.",
    liveCustomBody: "{title}",
    wantedOfferTitle: "Nova oferta no seu pedido",
    wantedOfferBody: "{name} respondeu a «{title}».",
    receiptConfirmTitle: "Confirmar receção",
    receiptConfirmBody: "{shop} · {product} foi digitalizado. Confirme a receção para fechar a encomenda.",
    courierNearTitle: "Estafeta a menos de 100 m",
    courierNearBody: "O seu estafeta {courier} está perto. Prepare-se para receber {product}.",
    shipdealPrivateTitle: "ShopDeal privado",
    shipdealPrivateBody: "Oferta personalizada a {money}. Link reservado a este comprador.",
    shipdealSentTitle: "ShopDeal enviado",
    shipdealSentBody: "A sua oferta a {money} foi enviada.",
    shipdealPaidTitle: "ShopDeal pago",
    shipdealPaidBody: "Pagamento confirmado · {money}",
    shipdealCancelledTitle: "ShopDeal cancelado",
    shipdealCancelledBody: "O vendedor cancelou a oferta. O link já não é válido.",
    shipdealCounterTitle: "Contraproposta recebida",
    shipdealNewOfferTitle: "Nova oferta ShopDeal",
    shipdealProposalBody: "Proposta a {money}",
    shipdealRejectedTitle: "ShopDeal recusado",
    shipdealRejectedBody: "A oferta privada foi recusada.",
    preorderPaidTitle: "Pré-encomenda confirmada",
    preorderPaidBody: "{product} · {money} pagos. Disponibilidade estimada: {eta}.",
    preorderNewTitle: "Nova pré-encomenda paga",
    preorderNewBody: "{buyer} pagou {qty} × {product} ({money}). {net} já está na sua carteira para preparar a encomenda.",
    preorderSupplyTitle: "Reabastecimento iniciado",
    preorderSupplyBody: "A loja está a encomendar {product}. Data estimada: {eta}.",
    preorderDelayTitle: "Nova data estimada",
    preorderDelayBody: "{product}: o reabastecimento está atrasado. Nova data estimada: {eta}. {reason}",
    preorderPartialTitle: "Recebido em parte",
    preorderPartialBody: "{product}: {got} de {qty} unidades recebidas para si.",
    preorderReceivedTitle: "Produto recebido na loja",
    preorderReceivedBody: "{product} chegou. A loja está a verificar a sua encomenda.",
    preorderReadyTitle: "A sua encomenda está pronta",
    preorderReadyBody: "{product}: escolha levantar na loja ou a entrega.",
    preorderPickupTitle: "Levantamento na loja pedido",
    preorderPickupBody: "{buyer} vai levantar {product}.",
    preorderDeliveryRequestTitle: "Entrega pedida",
    preorderDeliveryRequestBody: "{buyer} pede a entrega de {product}.",
    preorderFeeTitle: "Taxa de entrega a aceitar",
    preorderFeeBody: "{product}: entrega a {money}. Aceite para iniciar a entrega.",
    preorderDeliveryPaidTitle: "Entrega paga",
    preorderDeliveryPaidBody: "{buyer} pagou a entrega de {product} ({money}).",
    preorderCancelRequestTitle: "Cancelamento pedido",
    preorderCancelRequestBody: "{buyer} pede o cancelamento da pré-encomenda {product}.",
    preorderCancelRefusedTitle: "Cancelamento recusado",
    preorderCancelRefusedBody: "A loja mantém a sua pré-encomenda {product}. {note}",
    preorderRefundedTitle: "Pré-encomenda reembolsada",
    preorderRefundedBody: "{product}: {money} reembolsados no seu saldo.",
    preorderUnavailableTitle: "Produto indisponível",
    preorderUnavailableBody: "{product} não pode ser obtido. {money} reembolsados no seu saldo.",
    preorderRefundPendingTitle: "Pré-encomenda cancelada · reembolso pendente",
    preorderRefundPendingBody: "{product}: a loja tem de devolver o adiantamento recebido até {deadline}. Será reembolsado de {money} automaticamente.",
    preorderRefundDueTitle: "Adiantamento a devolver até {deadline}",
    preorderRefundDueBody: "{product} cancelada: precisa de {net} na sua carteira até {deadline} para reembolsar {buyer}. Levantamentos e novas pré-encomendas ficam bloqueados até lá; caso contrário, as suas lojas serão suspensas.",
    preorderRefundOverdueTitle: "Reembolso ainda pendente",
    preorderRefundOverdueBody: "{product}: a loja não devolveu o adiantamento a tempo e foi suspensa. Será reembolsado de {money} assim que o devolver. O apoio Kwetu Shop pode ajudar.",
    preorderSellerSuspendedTitle: "Lojas suspensas",
    preorderSellerSuspendedBody: "O adiantamento de {product} não foi devolvido a tempo: as suas lojas estão suspensas. Carregue a carteira com {net}: serão reativadas assim que {buyer} for reembolsado.",
    preorderShopReactivatedTitle: "Lojas reativadas",
    preorderShopReactivatedBody: "{buyer} foi reembolsado por {product}: as suas lojas estão novamente ativas.",
    orderRefundDoneTitle: "Foi reembolsado de {money}",
    orderRefundDoneBody: "{product}: a equipa Kwetu Shop aprovou o seu reembolso. {money} estão no seu saldo.",
    orderRefundPendingTitle: "Reembolso aprovado · pendente",
    orderRefundPendingBody: "{product}: {money} serão pagos automaticamente assim que a loja devolver o dinheiro da venda. Tem até {deadline}.",
    orderRefundOverdueTitle: "Reembolso ainda pendente",
    orderRefundOverdueBody: "{product}: a loja não devolveu o dinheiro a tempo e foi suspensa. Receberá {money} assim que o devolver. O apoio Kwetu Shop pode ajudar.",
    orderRefundDueTitle: "{due} a devolver até {deadline}",
    orderRefundDueBody: "{product}: após um problema comunicado, a equipa Kwetu Shop aprovou o reembolso do cliente. Precisa de {due} na sua carteira até {deadline}. Levantamentos e transferências ficam bloqueados até lá; caso contrário, as suas lojas serão suspensas.",
    orderRefundReclaimedTitle: "Venda reembolsada ao cliente",
    orderRefundReclaimedBody: "{product}: após um problema comunicado, a equipa Kwetu Shop reembolsou o cliente. {due} foram retirados da sua carteira, o valor recebido por esta venda.",
    orderRefundSuspendedTitle: "Lojas suspensas",
    orderRefundSuspendedBody: "O reembolso do cliente por {product} não foi coberto a tempo: as suas lojas estão suspensas. Coloque {due} na carteira: serão reativadas assim que o cliente for reembolsado.",
    orderRefundReactivatedTitle: "Lojas reativadas",
    orderRefundReactivatedBody: "O cliente foi reembolsado por {product}: as suas lojas estão novamente ativas.",
    orderRefundShareTitle: "{due} retirados do seu saldo",
    orderRefundShareBody: "A encomenda « {product} » foi reembolsada ao cliente: o valor recebido por ela foi retirado.",
    securityTitle: "Alerta de segurança — tentativas de início de sessão",
    securityEmailSubject: "Alerta de segurança — tentativa de início de sessão na sua conta Kwetu Shop",
    securityIntro: "Detetámos várias tentativas de início de sessão com uma palavra-passe incorreta na sua conta.",
    securityWhen: "Data e hora: {when} (Africa/Kinshasa)",
    securityDevice: "Dispositivo: {device}",
    securityIp: "Endereço IP: {ip}",
    securityLimited: "Por segurança, os inícios de sessão com palavra-passe foram temporariamente limitados.",
    securityAdvice: "Se não foi você, altere a sua palavra-passe no Kwetu Shop. Nunca partilhe a sua palavra-passe nem os seus códigos.",
  },
};

export const dictionaries: Record<UserLocale, Messages> = {
  fr,
  en,
  pt,
};
