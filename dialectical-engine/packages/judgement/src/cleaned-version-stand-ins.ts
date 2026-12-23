/**
 * WHAT MAY STAND IN PLACE OF A DETAIL in a cleaned version of a debate, and which words a detail itself may hold, for every language of the
 * site. The AI picks a role and one of its forms by number; it never writes a stand-in, so no judgement, new fact or other name can come in.
 *
 * FULL lists: the roles a private question is most often about. THIN lists: a person, another person, and a few places and numbers; a
 * detail that needs more is left for the person's own words. A role has every form a sentence may need (gender, case, article).
 */

/** Roles for people, then roles for places, companies and numbers. The key is what the AI names; it is never shown to a person. */
export const PERSON_ROLES = Object.freeze(["PERSON", "ANOTHER_PERSON", "ASKER", "TENANT", "LANDLORD", "NEIGHBOUR", "RELATIVE", "FRIEND", "COLLEAGUE", "EMPLOYER", "EMPLOYEE", "CUSTOMER",
  "SELLER", "BUYER", "DOCTOR", "TEACHER", "MANAGER"] as const);
export const THING_ROLES = Object.freeze(["COMPANY", "SHOP", "PHARMACY", "SCHOOL", "HOSPITAL", "WORKPLACE", "TOWN", "STREET", "PLACE", "ADDRESS", "PHONE", "EMAIL", "NUMBER"] as const);
export const STAND_IN_ROLES = Object.freeze([...PERSON_ROLES, ...THING_ROLES] as const);
export type StandInRole = typeof STAND_IN_ROLES[number];
export const isPersonRole = (role: StandInRole): boolean => (PERSON_ROLES as readonly string[]).includes(role);

type RoleForms = Readonly<Partial<Record<StandInRole, readonly string[]>>>;
/** "ROLE: form | form" a line. */
const roles = (lines: string): RoleForms => Object.freeze(Object.fromEntries(lines.trim().split("\n").map((line) => {
  const [role, forms] = line.trim().split(": ");
  return [role, Object.freeze(forms!.split(" | "))];
})));

const STAND_INS: Readonly<Record<string, RoleForms>> = Object.freeze({
  en: roles(`PERSON: someone | a person | the person
    ANOTHER_PERSON: someone else | another person | the other person
    ASKER: the person asking
    TENANT: the tenant | a tenant
    LANDLORD: the landlord | a landlord
    NEIGHBOUR: the neighbour | a neighbour
    RELATIVE: the relative | a relative
    FRIEND: the friend | a friend
    COLLEAGUE: the colleague | a colleague
    EMPLOYER: the employer | an employer
    EMPLOYEE: the employee | an employee
    CUSTOMER: the customer | a customer
    SELLER: the seller | a seller
    BUYER: the buyer | a buyer
    DOCTOR: the doctor | a doctor
    TEACHER: the teacher | a teacher
    MANAGER: the manager | a manager
    COMPANY: a company | the company
    SHOP: a shop | the shop
    PHARMACY: a pharmacy | the pharmacy
    SCHOOL: a school | the school
    HOSPITAL: a hospital | the hospital
    WORKPLACE: a workplace | the workplace
    TOWN: a town | the town
    STREET: a street | the street
    PLACE: a place | the place
    ADDRESS: an address | the address
    PHONE: a phone number | the phone number
    EMAIL: an email address | the email address
    NUMBER: a personal number | the personal number`),
  ro: roles(`PERSON: cineva | cuiva | o persoană | unei persoane | persoana | persoanei
    ANOTHER_PERSON: altcineva | altcuiva | altă persoană | altei persoane | cealaltă persoană | celeilalte persoane
    ASKER: persoana care întreabă | persoanei care întreabă
    TENANT: chiriașa | chiriașei | chiriașul | chiriașului | o chiriașă | unei chiriașe | un chiriaș | unui chiriaș | chiriașă | chiriaș
    LANDLORD: proprietara | proprietarei | proprietarul | proprietarului | o proprietară | unei proprietare | un proprietar | unui proprietar | proprietară | proprietar
    NEIGHBOUR: vecina | vecinei | vecinul | vecinului | o vecină | unei vecine | un vecin | unui vecin | vecină | vecin
    RELATIVE: ruda | rudei | o rudă | unei rude | rudă
    FRIEND: prietena | prietenei | prietenul | prietenului | o prietenă | unei prietene | un prieten | unui prieten | prietenă | prieten
    COLLEAGUE: colega | colegei | colegul | colegului | o colegă | unei colege | un coleg | unui coleg | colegă | coleg
    EMPLOYER: angajatoarea | angajatoarei | angajatorul | angajatorului | un angajator | unui angajator | angajator | o angajatoare | unei angajatoare | angajatoare
    EMPLOYEE: angajata | angajatei | angajatul | angajatului | o angajată | unei angajate | un angajat | unui angajat | angajată | angajat
    CUSTOMER: clienta | clientei | clientul | clientului | o clientă | unei cliente | un client | unui client | clientă | client
    SELLER: vânzătoarea | vânzătoarei | vânzătorul | vânzătorului | un vânzător | unui vânzător | vânzător | o vânzătoare | unei vânzătoare | vânzătoare
    BUYER: cumpărătoarea | cumpărătoarei | cumpărătorul | cumpărătorului | un cumpărător | unui cumpărător | cumpărător | o cumpărătoare | unei cumpărătoare | cumpărătoare
    DOCTOR: medicul | medicului | un medic | unui medic | medic | doctorița | doctoriței | o doctoriță | unei doctorițe | doctoriță
    TEACHER: profesoara | profesoarei | profesorul | profesorului | o profesoară | unei profesoare | un profesor | unui profesor | profesoară | profesor
    MANAGER: administratoarea | administratoarei | administratorul | administratorului | un administrator | unui administrator | administrator | o administratoare | unei administratoare | administratoare
    COMPANY: o firmă | unei firme | firma | firmei
    SHOP: un magazin | unui magazin | magazinul | magazinului | magazin
    PHARMACY: o farmacie | unei farmacii | farmacia | farmaciei
    SCHOOL: o școală | unei școli | școala | școlii
    HOSPITAL: un spital | unui spital | spitalul | spitalului | spital
    WORKPLACE: un loc de muncă | unui loc de muncă | locul de muncă | locului de muncă
    TOWN: un oraș | unui oraș | orașul | orașului | o localitate | unei localități | oraș
    STREET: o stradă | unei străzi | strada | străzii
    PLACE: un loc | unui loc | locul | locului
    ADDRESS: o adresă | unei adrese | adresa | adresei
    PHONE: un număr de telefon | unui număr de telefon | numărul de telefon | numărului de telefon
    EMAIL: o adresă de e-mail | unei adrese de e-mail | adresa de e-mail
    NUMBER: un număr personal | numărul personal`),
  de: roles(`PERSON: jemand | jemanden | jemandem | eine Person | einer Person | die Person | der Person
    ANOTHER_PERSON: jemand anderes | eine andere Person | einer anderen Person | die andere Person | der anderen Person
    ASKER: die fragende Person | der fragenden Person
    TENANT: die Mieterin | der Mieterin | der Mieter | den Mieter | dem Mieter | des Mieters | eine Mieterin | einer Mieterin | ein Mieter | einen Mieter | einem Mieter
    LANDLORD: die Vermieterin | der Vermieterin | der Vermieter | den Vermieter | dem Vermieter | des Vermieters | eine Vermieterin | einer Vermieterin | ein Vermieter | einen Vermieter | einem Vermieter
    NEIGHBOUR: die Nachbarin | der Nachbarin | der Nachbar | den Nachbarn | dem Nachbarn | des Nachbarn | eine Nachbarin | einer Nachbarin | ein Nachbar | einen Nachbarn | einem Nachbarn
    RELATIVE: die Verwandte | der Verwandten | der Verwandte | den Verwandten | dem Verwandten | des Verwandten | eine Verwandte | einer Verwandten | ein Verwandter | einen Verwandten | einem Verwandten
    FRIEND: die Freundin | der Freundin | der Freund | den Freund | dem Freund | des Freundes | eine Freundin | einer Freundin | ein Freund | einen Freund | einem Freund
    COLLEAGUE: die Kollegin | der Kollegin | der Kollege | den Kollegen | dem Kollegen | des Kollegen | eine Kollegin | einer Kollegin | ein Kollege | einen Kollegen | einem Kollegen
    EMPLOYER: die Arbeitgeberin | der Arbeitgeberin | der Arbeitgeber | den Arbeitgeber | dem Arbeitgeber | des Arbeitgebers | ein Arbeitgeber | einen Arbeitgeber | einem Arbeitgeber
    EMPLOYEE: die Angestellte | der Angestellten | der Angestellte | den Angestellten | dem Angestellten | des Angestellten | eine Angestellte | einer Angestellten | ein Angestellter | einen Angestellten | einem Angestellten
    CUSTOMER: die Kundin | der Kundin | der Kunde | den Kunden | dem Kunden | des Kunden | eine Kundin | einer Kundin | ein Kunde | einen Kunden | einem Kunden
    SELLER: die Verkäuferin | der Verkäuferin | der Verkäufer | den Verkäufer | dem Verkäufer | des Verkäufers | ein Verkäufer | einen Verkäufer | einem Verkäufer
    BUYER: die Käuferin | der Käuferin | der Käufer | den Käufer | dem Käufer | des Käufers | ein Käufer | einen Käufer | einem Käufer
    DOCTOR: die Ärztin | der Ärztin | der Arzt | den Arzt | dem Arzt | des Arztes | eine Ärztin | einer Ärztin | ein Arzt | einen Arzt | einem Arzt
    TEACHER: die Lehrerin | der Lehrerin | der Lehrer | den Lehrer | dem Lehrer | des Lehrers | eine Lehrerin | einer Lehrerin | ein Lehrer | einen Lehrer | einem Lehrer
    MANAGER: die Verwalterin | der Verwalterin | der Verwalter | den Verwalter | dem Verwalter | des Verwalters | ein Verwalter | einen Verwalter | einem Verwalter
    COMPANY: eine Firma | einer Firma | die Firma | der Firma
    SHOP: ein Geschäft | einem Geschäft | das Geschäft | dem Geschäft
    PHARMACY: eine Apotheke | einer Apotheke | die Apotheke | der Apotheke
    SCHOOL: eine Schule | einer Schule | die Schule | der Schule
    HOSPITAL: ein Krankenhaus | einem Krankenhaus | das Krankenhaus | dem Krankenhaus
    WORKPLACE: ein Arbeitsplatz | einem Arbeitsplatz | der Arbeitsplatz | dem Arbeitsplatz
    TOWN: eine Stadt | einer Stadt | die Stadt | der Stadt
    STREET: eine Straße | einer Straße | die Straße | der Straße
    PLACE: ein Ort | einem Ort | der Ort | dem Ort
    ADDRESS: eine Adresse | einer Adresse | die Adresse | der Adresse
    PHONE: eine Telefonnummer | einer Telefonnummer | die Telefonnummer | der Telefonnummer
    EMAIL: eine E-Mail-Adresse | einer E-Mail-Adresse | die E-Mail-Adresse | der E-Mail-Adresse
    NUMBER: eine persönliche Nummer | die persönliche Nummer`),
  fr: roles(`PERSON: quelqu'un | une personne | la personne
    ANOTHER_PERSON: quelqu'un d'autre | une autre personne | l'autre personne
    ASKER: la personne qui pose la question
    TENANT: la locataire | le locataire | une locataire | un locataire
    LANDLORD: la propriétaire | le propriétaire | une propriétaire | un propriétaire
    NEIGHBOUR: la voisine | le voisin | une voisine | un voisin
    RELATIVE: un membre de la famille | une parente | un parent
    FRIEND: l'amie | l'ami | une amie | un ami
    COLLEAGUE: la collègue | le collègue | une collègue | un collègue
    EMPLOYER: l'employeuse | l'employeur | une employeuse | un employeur
    EMPLOYEE: l'employée | l'employé | une employée | un employé
    CUSTOMER: la cliente | le client | une cliente | un client
    SELLER: la vendeuse | le vendeur | une vendeuse | un vendeur
    BUYER: l'acheteuse | l'acheteur | une acheteuse | un acheteur
    DOCTOR: le médecin | un médecin
    TEACHER: l'enseignante | l'enseignant | une enseignante | un enseignant
    MANAGER: la gestionnaire | le gestionnaire | une gestionnaire | un gestionnaire
    COMPANY: une entreprise | l'entreprise
    SHOP: un magasin | le magasin
    PHARMACY: une pharmacie | la pharmacie
    SCHOOL: une école | l'école
    HOSPITAL: un hôpital | l'hôpital
    WORKPLACE: un lieu de travail | le lieu de travail
    TOWN: une ville | la ville
    STREET: une rue | la rue
    PLACE: un lieu | le lieu
    ADDRESS: une adresse | l'adresse
    PHONE: un numéro de téléphone | le numéro de téléphone
    EMAIL: une adresse e-mail | l'adresse e-mail
    NUMBER: un numéro personnel | le numéro personnel`),
  es: roles(`PERSON: alguien | una persona | la persona
    ANOTHER_PERSON: otra persona | la otra persona
    ASKER: la persona que pregunta
    TENANT: la inquilina | el inquilino | una inquilina | un inquilino
    LANDLORD: la propietaria | el propietario | una propietaria | un propietario
    NEIGHBOUR: la vecina | el vecino | una vecina | un vecino
    RELATIVE: un familiar | una familiar | el familiar | la familiar
    FRIEND: la amiga | el amigo | una amiga | un amigo
    COLLEAGUE: la compañera de trabajo | el compañero de trabajo | una compañera de trabajo | un compañero de trabajo
    EMPLOYER: la empleadora | el empleador | una empleadora | un empleador
    EMPLOYEE: la empleada | el empleado | una empleada | un empleado
    CUSTOMER: la clienta | el cliente | una clienta | un cliente
    SELLER: la vendedora | el vendedor | una vendedora | un vendedor
    BUYER: la compradora | el comprador | una compradora | un comprador
    DOCTOR: la médica | el médico | una médica | un médico
    TEACHER: la profesora | el profesor | una profesora | un profesor
    MANAGER: la administradora | el administrador | una administradora | un administrador
    COMPANY: una empresa | la empresa
    SHOP: una tienda | la tienda
    PHARMACY: una farmacia | la farmacia
    SCHOOL: una escuela | la escuela
    HOSPITAL: un hospital | el hospital
    WORKPLACE: un lugar de trabajo | el lugar de trabajo
    TOWN: una ciudad | la ciudad
    STREET: una calle | la calle
    PLACE: un lugar | el lugar
    ADDRESS: una dirección | la dirección
    PHONE: un número de teléfono | el número de teléfono
    EMAIL: una dirección de correo electrónico | la dirección de correo electrónico
    NUMBER: un número personal | el número personal`),
  it: roles(`PERSON: qualcuno | una persona | la persona
    ANOTHER_PERSON: qualcun altro | un'altra persona | l'altra persona
    ASKER: la persona che chiede
    TENANT: l'inquilina | l'inquilino | un'inquilina | un inquilino
    LANDLORD: la proprietaria | il proprietario | una proprietaria | un proprietario
    NEIGHBOUR: la vicina | il vicino | una vicina | un vicino
    RELATIVE: una parente | un parente | la parente | il parente
    FRIEND: l'amica | l'amico | un'amica | un amico
    COLLEAGUE: la collega | il collega | una collega | un collega
    EMPLOYER: la datrice di lavoro | il datore di lavoro | un datore di lavoro
    EMPLOYEE: la dipendente | il dipendente | una dipendente | un dipendente
    CUSTOMER: la cliente | il cliente | una cliente | un cliente
    SELLER: la venditrice | il venditore | una venditrice | un venditore
    BUYER: l'acquirente | un'acquirente | un acquirente
    DOCTOR: il medico | un medico
    TEACHER: l'insegnante | un'insegnante | un insegnante
    MANAGER: l'amministratrice | l'amministratore | un'amministratrice | un amministratore
    COMPANY: un'azienda | l'azienda
    SHOP: un negozio | il negozio
    PHARMACY: una farmacia | la farmacia
    SCHOOL: una scuola | la scuola
    HOSPITAL: un ospedale | l'ospedale
    WORKPLACE: un luogo di lavoro | il luogo di lavoro
    TOWN: una città | la città
    STREET: una via | la via
    PLACE: un luogo | il luogo
    ADDRESS: un indirizzo | l'indirizzo
    PHONE: un numero di telefono | il numero di telefono
    EMAIL: un indirizzo e-mail | l'indirizzo e-mail
    NUMBER: un numero personale | il numero personale`),
  pt: roles(`PERSON: alguém | uma pessoa | a pessoa
    ANOTHER_PERSON: outra pessoa | a outra pessoa
    ASKER: a pessoa que pergunta
    TENANT: a inquilina | o inquilino | uma inquilina | um inquilino
    LANDLORD: a proprietária | o proprietário | uma proprietária | um proprietário
    NEIGHBOUR: a vizinha | o vizinho | uma vizinha | um vizinho
    RELATIVE: um familiar | o familiar
    FRIEND: a amiga | o amigo | uma amiga | um amigo
    COLLEAGUE: a colega | o colega | uma colega | um colega
    EMPLOYER: a empregadora | o empregador | uma empregadora | um empregador
    EMPLOYEE: a funcionária | o funcionário | uma funcionária | um funcionário
    CUSTOMER: a cliente | o cliente | uma cliente | um cliente
    SELLER: a vendedora | o vendedor | uma vendedora | um vendedor
    BUYER: a compradora | o comprador | uma compradora | um comprador
    DOCTOR: a médica | o médico | uma médica | um médico
    TEACHER: a professora | o professor | uma professora | um professor
    MANAGER: a administradora | o administrador | uma administradora | um administrador
    COMPANY: uma empresa | a empresa
    SHOP: uma loja | a loja
    PHARMACY: uma farmácia | a farmácia
    SCHOOL: uma escola | a escola
    HOSPITAL: um hospital | o hospital
    WORKPLACE: um local de trabalho | o local de trabalho
    TOWN: uma cidade | a cidade
    STREET: uma rua | a rua
    PLACE: um lugar | o lugar
    ADDRESS: um endereço | o endereço
    PHONE: um número de telefone | o número de telefone
    EMAIL: um endereço de e-mail | o endereço de e-mail
    NUMBER: um número pessoal | o número pessoal`),
  nl: roles(`PERSON: iemand | een persoon | de persoon
    ANOTHER_PERSON: iemand anders | een andere persoon | de andere persoon
    ASKER: de vraagsteller
    TENANT: de huurder | een huurder
    LANDLORD: de verhuurder | een verhuurder
    NEIGHBOUR: de buurvrouw | de buurman | een buurvrouw | een buurman
    RELATIVE: het familielid | een familielid
    FRIEND: de vriendin | de vriend | een vriendin | een vriend
    COLLEAGUE: de collega | een collega
    EMPLOYER: de werkgever | een werkgever
    EMPLOYEE: de werknemer | een werknemer
    CUSTOMER: de klant | een klant
    SELLER: de verkoper | een verkoper
    BUYER: de koper | een koper
    DOCTOR: de arts | een arts
    TEACHER: de leraar | de lerares | een leraar | een lerares
    MANAGER: de beheerder | een beheerder
    COMPANY: een bedrijf | het bedrijf
    SHOP: een winkel | de winkel
    PHARMACY: een apotheek | de apotheek
    SCHOOL: een school | de school
    HOSPITAL: een ziekenhuis | het ziekenhuis
    WORKPLACE: een werkplek | de werkplek
    TOWN: een stad | de stad
    STREET: een straat | de straat
    PLACE: een plaats | de plaats
    ADDRESS: een adres | het adres
    PHONE: een telefoonnummer | het telefoonnummer
    EMAIL: een e-mailadres | het e-mailadres
    NUMBER: een persoonlijk nummer | het persoonlijke nummer`),
  sv: roles(`PERSON: någon | en person | personen
    ANOTHER_PERSON: någon annan | en annan person | den andra personen
    ASKER: den som frågar
    TENANT: hyresgästen | en hyresgäst
    LANDLORD: hyresvärden | en hyresvärd
    NEIGHBOUR: grannen | en granne
    RELATIVE: släktingen | en släkting
    FRIEND: vännen | en vän
    COLLEAGUE: kollegan | en kollega
    EMPLOYER: arbetsgivaren | en arbetsgivare
    EMPLOYEE: den anställda | en anställd
    CUSTOMER: kunden | en kund
    SELLER: säljaren | en säljare
    BUYER: köparen | en köpare
    DOCTOR: läkaren | en läkare
    TEACHER: läraren | en lärare
    MANAGER: förvaltaren | en förvaltare
    COMPANY: ett företag | företaget
    SHOP: en butik | butiken
    PHARMACY: ett apotek | apoteket
    SCHOOL: en skola | skolan
    HOSPITAL: ett sjukhus | sjukhuset
    WORKPLACE: en arbetsplats | arbetsplatsen
    TOWN: en stad | staden
    STREET: en gata | gatan
    PLACE: en plats | platsen
    ADDRESS: en adress | adressen
    PHONE: ett telefonnummer | telefonnumret
    EMAIL: en e-postadress | e-postadressen
    NUMBER: ett personligt nummer | det personliga numret`),
  da: roles(`PERSON: nogen | en person | personen
    ANOTHER_PERSON: en anden | en anden person | den anden person
    ASKER: den, der spørger
    TENANT: lejeren | en lejer
    LANDLORD: udlejeren | en udlejer
    NEIGHBOUR: naboen | en nabo
    RELATIVE: slægtningen | en slægtning
    FRIEND: vennen | veninden | en ven | en veninde
    COLLEAGUE: kollegaen | en kollega
    EMPLOYER: arbejdsgiveren | en arbejdsgiver
    EMPLOYEE: medarbejderen | en medarbejder
    CUSTOMER: kunden | en kunde
    SELLER: sælgeren | en sælger
    BUYER: køberen | en køber
    DOCTOR: lægen | en læge
    TEACHER: læreren | en lærer
    MANAGER: administratoren | en administrator
    COMPANY: et firma | firmaet
    SHOP: en butik | butikken
    PHARMACY: et apotek | apoteket
    SCHOOL: en skole | skolen
    HOSPITAL: et hospital | hospitalet
    WORKPLACE: en arbejdsplads | arbejdspladsen
    TOWN: en by | byen
    STREET: en gade | gaden
    PLACE: et sted | stedet
    ADDRESS: en adresse | adressen
    PHONE: et telefonnummer | telefonnummeret
    EMAIL: en e-mailadresse | e-mailadressen
    NUMBER: et personligt nummer | det personlige nummer`),
  uk: roles(`PERSON: хтось | когось | комусь | кимось | людина | людини | людині | людину | людиною
    ANOTHER_PERSON: хтось інший | когось іншого | комусь іншому | інша людина | іншої людини | іншій людині | іншу людину | іншою людиною
    TENANT: орендарка | орендарки | орендарці | орендарку | орендаркою | орендар | орендаря | орендарю | орендарем
    LANDLORD: власниця | власниці | власницю | власницею | власник | власника | власнику | власником
    NEIGHBOUR: сусідка | сусідки | сусідці | сусідку | сусідкою | сусід | сусіда | сусідові | сусідом
    RELATIVE: родичка | родички | родичці | родичку | родичкою | родич | родича | родичу | родичем
    FRIEND: подруга | подруги | подрузі | подругу | подругою | друг | друга | другові | другом
    COLLEAGUE: колега | колеги | колезі | колегу | колегою
    CUSTOMER: клієнтка | клієнтки | клієнтці | клієнтку | клієнткою | клієнт | клієнта | клієнту | клієнтом
    DOCTOR: лікарка | лікарки | лікарці | лікарку | лікаркою | лікар | лікаря | лікарю | лікарем
    TEACHER: вчителька | вчительки | вчительці | вчительку | вчителькою | вчитель | вчителя | вчителю | вчителем
    COMPANY: компанія | компанії | компанію | компанією
    SHOP: магазин | магазину | магазином | магазині
    PHARMACY: аптека | аптеки | аптеці | аптеку | аптекою
    SCHOOL: школа | школи | школі | школу | школою
    HOSPITAL: лікарня | лікарні | лікарню | лікарнею
    TOWN: місто | міста | місту | містом | місті
    STREET: вулиця | вулиці | вулицю | вулицею
    ADDRESS: адреса | адреси | адресі | адресу | адресою
    PHONE: номер телефону | номера телефону | номером телефону
    NUMBER: особистий номер | особистого номера`),
  ru: roles(`PERSON: кто-то | кого-то | кому-то | кем-то | человек | человека | человеку | человеком
    ANOTHER_PERSON: кто-то другой | кого-то другого | кому-то другому | другой человек | другого человека | другому человеку | другим человеком
    TENANT: арендатор | арендатора | арендатору | арендатором
    LANDLORD: владелица | владелицы | владелице | владелицу | владелицей | владелец | владельца | владельцу | владельцем
    NEIGHBOUR: соседка | соседки | соседке | соседку | соседкой | сосед | соседа | соседу | соседом
    RELATIVE: родственница | родственницы | родственнице | родственницу | родственницей | родственник | родственника | родственнику | родственником
    FRIEND: подруга | подруги | подруге | подругу | подругой | друг | друга | другу | другом
    COLLEAGUE: коллега | коллеги | коллеге | коллегу | коллегой
    CUSTOMER: клиентка | клиентки | клиентке | клиентку | клиенткой | клиент | клиента | клиенту | клиентом
    DOCTOR: врач | врача | врачу | врачом
    TEACHER: учительница | учительницы | учительнице | учительницу | учительницей | учитель | учителя | учителю | учителем
    COMPANY: компания | компании | компанию | компанией
    SHOP: магазин | магазина | магазину | магазином | магазине
    PHARMACY: аптека | аптеки | аптеке | аптеку | аптекой
    SCHOOL: школа | школы | школе | школу | школой
    HOSPITAL: больница | больницы | больнице | больницу | больницей
    TOWN: город | города | городу | городом | городе
    STREET: улица | улицы | улице | улицу | улицей
    ADDRESS: адрес | адреса | адресу | адресом | адресе
    PHONE: номер телефона | номера телефона | номером телефона
    NUMBER: личный номер | личного номера`),
  pl: roles(`PERSON: ktoś | kogoś | komuś | kimś | osoba | osoby | osobie | osobę | osobą
    ANOTHER_PERSON: ktoś inny | kogoś innego | komuś innemu | kimś innym | inna osoba | innej osoby | innej osobie | inną osobę | inną osobą
    TENANT: najemczyni | najemczynię | najemczynią | najemca | najemcy | najemcę | najemcą
    LANDLORD: właścicielka | właścicielki | właścicielce | właścicielkę | właścicielką | właściciel | właściciela | właścicielowi | właścicielem
    NEIGHBOUR: sąsiadka | sąsiadki | sąsiadce | sąsiadkę | sąsiadką | sąsiad | sąsiada | sąsiadowi | sąsiadem
    RELATIVE: krewna | krewnej | krewną | krewny | krewnego | krewnemu | krewnym
    COLLEAGUE: koleżanka | koleżanki | koleżance | koleżankę | koleżanką | kolega | kolegi | koledze | kolegę | kolegą
    DOCTOR: lekarka | lekarki | lekarce | lekarkę | lekarką | lekarz | lekarza | lekarzowi | lekarzem
    TEACHER: nauczycielka | nauczycielki | nauczycielce | nauczycielkę | nauczycielką | nauczyciel | nauczyciela | nauczycielowi | nauczycielem
    COMPANY: firma | firmy | firmie | firmę | firmą
    PHARMACY: apteka | apteki | aptece | aptekę | apteką
    SCHOOL: szkoła | szkoły | szkole | szkołę | szkołą
    HOSPITAL: szpital | szpitala | szpitalowi | szpitalem | szpitalu
    TOWN: miasto | miasta | miastu | miastem | mieście
    STREET: ulica | ulicy | ulicę | ulicą
    ADDRESS: adres | adresu | adresem | adresie
    PHONE: numer telefonu | numeru telefonu | numerem telefonu
    NUMBER: numer osobisty | numeru osobistego`),
  id: roles(`PERSON: seseorang | orang itu
    ANOTHER_PERSON: orang lain
    ASKER: orang yang bertanya
    TENANT: penyewa | penyewa itu
    LANDLORD: pemilik rumah | pemilik rumah itu
    NEIGHBOUR: tetangga | tetangga itu
    RELATIVE: kerabat | kerabat itu
    FRIEND: teman | teman itu
    COLLEAGUE: rekan kerja | rekan kerja itu
    EMPLOYER: pemberi kerja | pemberi kerja itu
    EMPLOYEE: karyawan | karyawan itu
    CUSTOMER: pelanggan | pelanggan itu
    SELLER: penjual | penjual itu
    BUYER: pembeli | pembeli itu
    DOCTOR: dokter | dokter itu
    TEACHER: guru | guru itu
    MANAGER: pengelola | pengelola itu
    COMPANY: sebuah perusahaan | perusahaan itu
    SHOP: sebuah toko | toko itu
    PHARMACY: sebuah apotek | apotek itu
    SCHOOL: sebuah sekolah | sekolah itu
    HOSPITAL: sebuah rumah sakit | rumah sakit itu
    TOWN: sebuah kota | kota itu
    STREET: sebuah jalan | jalan itu
    PLACE: suatu tempat | tempat itu
    ADDRESS: sebuah alamat | alamat itu
    PHONE: nomor telepon
    EMAIL: alamat email
    NUMBER: nomor pribadi`),
  vi: roles(`PERSON: một người | người đó
    ANOTHER_PERSON: một người khác | người khác
    ASKER: người hỏi
    TENANT: người thuê nhà
    LANDLORD: chủ nhà
    NEIGHBOUR: người hàng xóm
    RELATIVE: một người họ hàng | người họ hàng
    FRIEND: một người bạn | người bạn
    COLLEAGUE: một đồng nghiệp | đồng nghiệp
    CUSTOMER: khách hàng
    SELLER: người bán
    BUYER: người mua
    DOCTOR: bác sĩ
    TEACHER: giáo viên
    COMPANY: một công ty | công ty
    SHOP: một cửa hàng | cửa hàng
    PHARMACY: một hiệu thuốc | hiệu thuốc
    SCHOOL: một trường học | trường học
    HOSPITAL: một bệnh viện | bệnh viện
    TOWN: một thành phố | thành phố
    STREET: một con đường | con đường
    PLACE: một nơi | nơi đó
    ADDRESS: một địa chỉ | địa chỉ
    PHONE: số điện thoại
    NUMBER: số cá nhân`),
  zh: roles(`PERSON: 某人 | 这个人
    ANOTHER_PERSON: 另一个人
    ASKER: 提问者
    TENANT: 租客
    LANDLORD: 房东
    NEIGHBOUR: 邻居
    RELATIVE: 亲戚
    FRIEND: 朋友
    COLLEAGUE: 同事
    EMPLOYER: 雇主
    EMPLOYEE: 员工
    CUSTOMER: 顾客
    SELLER: 卖家
    BUYER: 买家
    DOCTOR: 医生
    TEACHER: 老师
    MANAGER: 管理员
    COMPANY: 某公司 | 一家公司
    SHOP: 某商店 | 一家商店
    PHARMACY: 某药店 | 一家药店
    SCHOOL: 某学校 | 一所学校
    HOSPITAL: 某医院 | 一家医院
    TOWN: 某城市 | 一个城市
    STREET: 某街道 | 一条街
    PLACE: 某地 | 一个地方
    ADDRESS: 某地址 | 一个地址
    PHONE: 一个电话号码
    NUMBER: 一个个人号码`),
  ja: roles(`PERSON: ある人 | その人
    ANOTHER_PERSON: 別の人
    ASKER: 質問者
    TENANT: 借主
    LANDLORD: 大家
    NEIGHBOUR: 隣人
    RELATIVE: 親族
    FRIEND: 友人
    COLLEAGUE: 同僚
    EMPLOYER: 雇用主
    EMPLOYEE: 従業員
    CUSTOMER: 客
    SELLER: 売主
    BUYER: 買主
    DOCTOR: 医師
    TEACHER: 教師
    MANAGER: 管理人
    COMPANY: ある会社 | その会社
    SHOP: ある店 | その店
    PHARMACY: ある薬局 | その薬局
    SCHOOL: ある学校 | その学校
    HOSPITAL: ある病院 | その病院
    TOWN: ある町 | その町
    STREET: ある通り | その通り
    PLACE: ある場所 | その場所
    ADDRESS: ある住所 | その住所
    PHONE: 電話番号
    NUMBER: 個人番号`),
  ko: roles(`PERSON: 어떤 사람 | 그 사람
    ANOTHER_PERSON: 다른 사람
    TENANT: 세입자
    LANDLORD: 집주인
    NEIGHBOUR: 이웃
    RELATIVE: 친척
    FRIEND: 친구
    COLLEAGUE: 동료
    CUSTOMER: 고객
    DOCTOR: 의사
    TEACHER: 교사
    MANAGER: 관리인
    COMPANY: 한 회사 | 그 회사
    SHOP: 한 가게 | 그 가게
    PHARMACY: 한 약국 | 그 약국
    SCHOOL: 한 학교 | 그 학교
    HOSPITAL: 한 병원 | 그 병원
    TOWN: 한 도시 | 그 도시
    PLACE: 어떤 곳 | 그곳
    ADDRESS: 주소
    PHONE: 전화번호`),
  tr: roles(`PERSON: biri | birini | birine | birinin | bir kişi | kişi | kişiyi | kişiye | kişinin
    ANOTHER_PERSON: başka biri | başka birini | başka birine | başka birinin | başka bir kişi
    TENANT: kiracı | kiracıyı | kiracıya | kiracının
    LANDLORD: ev sahibi | ev sahibini | ev sahibine | ev sahibinin
    NEIGHBOUR: komşu | komşuyu | komşuya | komşunun
    COMPANY: bir şirket | bir şirketin | şirket
    TOWN: bir şehir | bir şehrin | şehir
    PLACE: bir yer | bir yerin
    ADDRESS: bir adres | adres
    PHONE: bir telefon numarası | telefon numarası`),
  bg: roles(`PERSON: някой | някого | един човек | човекът | човека
    ANOTHER_PERSON: друг човек | другият човек | другия човек
    TENANT: наемателката | наемателят | наемателя | един наемател
    LANDLORD: собственичката | собственикът | собственика | един собственик
    NEIGHBOUR: съседката | съседът | съседа | една съседка | един съсед
    COMPANY: една фирма | фирмата
    TOWN: един град | градът | града
    PLACE: едно място | мястото
    ADDRESS: един адрес | адресът | адреса
    PHONE: телефонен номер | телефонния номер`),
  el: roles(`PERSON: κάποιος | κάποιου | κάποιον | κάποια | κάποιας | ένα άτομο | ενός ατόμου | το άτομο | του ατόμου
    ANOTHER_PERSON: κάποιος άλλος | κάποιου άλλου | κάποιον άλλον | ένα άλλο άτομο | ενός άλλου ατόμου
    NEIGHBOUR: ο γείτονας | του γείτονα | τον γείτονα | η γειτόνισσα | της γειτόνισσας | τη γειτόνισσα
    COMPANY: μια εταιρεία | μιας εταιρείας | η εταιρεία | της εταιρείας
    TOWN: μια πόλη | μιας πόλης | η πόλη | της πόλης
    PLACE: ένα μέρος | ενός μέρους
    ADDRESS: μια διεύθυνση | μιας διεύθυνσης
    PHONE: ένας αριθμός τηλεφώνου | έναν αριθμό τηλεφώνου`),
  cs: roles(`PERSON: někdo | někoho | někomu | někým | osoba | osoby | osobě | osobu | osobou
    ANOTHER_PERSON: někdo jiný | někoho jiného | někomu jinému | jiná osoba | jiné osoby | jiné osobě | jinou osobu | jinou osobou
    NEIGHBOUR: sousedka | sousedky | sousedce | sousedku | sousedkou | soused | souseda | sousedovi | sousedem
    COMPANY: firma | firmy | firmě | firmu | firmou
    TOWN: město | města | městu | městem | městě
    ADDRESS: adresa | adresy | adrese | adresu | adresou
    PHONE: telefonní číslo | telefonního čísla | telefonním číslem`),
  sk: roles(`PERSON: niekto | niekoho | niekomu | niekým | osoba | osoby | osobe | osobu | osobou
    ANOTHER_PERSON: niekto iný | niekoho iného | niekomu inému | iná osoba | inej osoby | inej osobe | inú osobu | inou osobou
    NEIGHBOUR: susedka | susedky | susedke | susedku | susedkou | sused | suseda | susedovi | susedom
    COMPANY: firma | firmy | firme | firmu | firmou
    TOWN: mesto | mesta | mestu | mestom | meste
    ADDRESS: adresa | adresy | adrese | adresu | adresou
    PHONE: telefónne číslo | telefónneho čísla | telefónnym číslom`),
  hr: roles(`PERSON: netko | nekoga | nekome | nekim | osoba | osobe | osobi | osobu | osobom
    ANOTHER_PERSON: netko drugi | nekoga drugog | nekome drugom | druga osoba | druge osobe | drugoj osobi | drugu osobu | drugom osobom
    NEIGHBOUR: susjeda | susjede | susjedi | susjedu | susjedom | susjed
    COMPANY: tvrtka | tvrtke | tvrtki | tvrtku | tvrtkom
    TOWN: grad | grada | gradu | gradom
    ADDRESS: adresa | adrese | adresi | adresu | adresom
    PHONE: telefonski broj | telefonskog broja | telefonskim brojem`),
  sl: roles(`PERSON: nekdo | nekoga | nekomu | nekom | oseba | osebe | osebi | osebo
    ANOTHER_PERSON: nekdo drug | nekoga drugega | nekomu drugemu | druga oseba | druge osebe | drugi osebi | drugo osebo
    COMPANY: podjetje | podjetja | podjetju | podjetjem
    TOWN: mesto | mesta | mestu | mestom
    ADDRESS: naslov | naslova | naslovu | naslovom
    PHONE: telefonska številka | telefonske številke | telefonsko številko`),
  hu: roles(`PERSON: valaki | valakit | valakinek | valakivel | egy személy | egy személyt | egy személynek
    ANOTHER_PERSON: valaki más | valaki mást | valaki másnak | egy másik személy | egy másik személyt | egy másik személynek
    COMPANY: egy cég | egy céget | egy cégnek | egy cégnél
    TOWN: egy város | egy várost | egy városnak | egy városban
    PLACE: egy hely | egy helyet | egy helyen
    ADDRESS: egy cím | egy címet | egy címen
    PHONE: egy telefonszám | egy telefonszámot`),
  lt: roles(`PERSON: kažkas | kažko | kažkam | kažką | asmuo | asmens | asmeniui | asmenį | asmeniu
    ANOTHER_PERSON: kažkas kitas | kitas asmuo | kito asmens | kitam asmeniui | kitą asmenį | kitu asmeniu
    COMPANY: įmonė | įmonės | įmonei | įmonę | įmonėje
    TOWN: miestas | miesto | miestui | miestą | mieste
    ADDRESS: adresas | adreso | adresui | adresą | adresu
    PHONE: telefono numeris | telefono numerio | telefono numerį`),
  lv: roles(`PERSON: kāds | kāda | kādam | kādu | persona | personas | personai | personu
    ANOTHER_PERSON: kāds cits | kāda cita | kādam citam | cita persona | citas personas | citai personai | citu personu
    COMPANY: uzņēmums | uzņēmuma | uzņēmumam | uzņēmumu | uzņēmumā
    TOWN: pilsēta | pilsētas | pilsētai | pilsētu | pilsētā
    ADDRESS: adrese | adreses | adresei | adresi | adresē
    PHONE: tālruņa numurs | tālruņa numura | tālruņa numuru`),
  et: roles(`PERSON: keegi | kellegi | kedagi | kellelegi | isik | isiku | isikut | isikule
    ANOTHER_PERSON: keegi teine | kellegi teise | kedagi teist | teine isik | teise isiku | teist isikut | teisele isikule
    COMPANY: üks ettevõte | ühe ettevõtte | ühte ettevõtet | ühes ettevõttes
    TOWN: üks linn | ühe linna | ühte linna | ühes linnas
    ADDRESS: aadress | aadressi | aadressil
    PHONE: telefoninumber | telefoninumbri | telefoninumbrit`),
  fi: roles(`PERSON: joku | jonkun | jotakuta | jollekulle | henkilö | henkilön | henkilöä | henkilölle
    ANOTHER_PERSON: joku toinen | jonkun toisen | toinen henkilö | toisen henkilön | toista henkilöä | toiselle henkilölle
    COMPANY: eräs yritys | erään yrityksen | erästä yritystä | eräässä yrityksessä
    TOWN: eräs kaupunki | erään kaupungin | eräässä kaupungissa
    ADDRESS: osoite | osoitteen | osoitteessa
    PHONE: puhelinnumero | puhelinnumeron | puhelinnumeroa`),
  ga: roles(`PERSON: duine | an duine | duine éigin
    ANOTHER_PERSON: duine eile
    COMPANY: comhlacht | an comhlacht
    TOWN: baile | an baile
    PLACE: áit | áit éigin
    ADDRESS: seoladh
    PHONE: uimhir theileafóin`),
  mt: roles(`PERSON: xi ħadd | persuna | il-persuna
    ANOTHER_PERSON: xi ħadd ieħor | persuna oħra
    COMPANY: kumpanija | il-kumpanija
    TOWN: belt | il-belt
    PLACE: post | il-post
    ADDRESS: indirizz | l-indirizz
    PHONE: numru tat-telefon`),
  ar: roles(`PERSON: شخص ما | الشخص | شخص
    ANOTHER_PERSON: شخص آخر | الشخص الآخر
    TENANT: المستأجرة | المستأجر
    LANDLORD: المالكة | المالك
    NEIGHBOUR: الجارة | الجار
    COMPANY: شركة | الشركة
    TOWN: مدينة | المدينة
    PLACE: مكان | المكان
    ADDRESS: عنوان | العنوان
    PHONE: رقم هاتف | رقم الهاتف`),
  he: roles(`PERSON: מישהו | מישהי | אדם | האדם
    ANOTHER_PERSON: מישהו אחר | מישהי אחרת | אדם אחר
    TENANT: השוכרת | השוכר
    NEIGHBOUR: השכנה | השכן
    COMPANY: חברה | החברה
    TOWN: עיר | העיר
    PLACE: מקום | המקום
    ADDRESS: כתובת | הכתובת
    PHONE: מספר טלפון | מספר הטלפון`),
  hi: roles(`PERSON: कोई व्यक्ति | किसी व्यक्ति | एक व्यक्ति | वह व्यक्ति | उस व्यक्ति
    ANOTHER_PERSON: कोई और व्यक्ति | किसी और व्यक्ति | दूसरा व्यक्ति | दूसरे व्यक्ति
    TENANT: किरायेदार
    NEIGHBOUR: पड़ोसी
    COMPANY: एक कंपनी | कंपनी
    TOWN: एक शहर | शहर
    PLACE: एक जगह | जगह
    ADDRESS: एक पता | पता
    PHONE: एक फ़ोन नंबर | फ़ोन नंबर`)
});
/** The languages whose list holds only the plainest roles: a detail there is more often left for the person's own words. */
export const THIN_STAND_INS = Object.freeze(["ar", "bg", "cs", "el", "et", "fi", "ga", "he", "hi", "hr", "hu", "lt", "lv", "mt", "sk", "sl", "tr"] as const);
export const STAND_IN_LANGUAGES: readonly string[] = Object.freeze(Object.keys(STAND_INS));
/** The stand-ins of a language, by its two letters; none in a language the site does not have. */
export const standInsOf = (language: string): RoleForms => STAND_INS[language] ?? {};

/* ----------------------------------------------------------------- the small-letter words a detail may hold */

/** Articles, which may open a detail and go with it ("the Unirea pharmacy", "lui Ion"). */
export const ARTICLES: Readonly<Record<string, string>> = Object.freeze({
  en: "the a an", ro: "lui", de: "der die das den dem des", fr: "le la les l", es: "el la los las", it: "il lo la l i gli le", pt: "o a os as", nl: "de het", el: "ο η το οι τα του της τον την τη", hu: "a az", ga: "an na", mt: "il l"
});
/** Words of place that may stand between two names of one detail ("the Unirea pharmacy in Cluj"). None says who does what to whom. */
export const PLACE_LINKS: Readonly<Record<string, string>> = Object.freeze({
  en: "of in at on near", ro: "din de la în pe lângă", de: "in im am an aus von bei auf", fr: "de du des d à au aux en dans sur", es: "de del en", it: "di del della dello dei in a nel nella", pt: "de do da dos das em no na",
  nl: "van in op aan te bij", sv: "i på vid från", da: "i på ved fra", uk: "у в на зі з із", ru: "в на из с", pl: "w we na z ze", bg: "в във на от", cs: "v ve na z ze", sk: "v vo na z zo", hr: "u na iz", sl: "v na iz",
  el: "στο στη στην στον από", id: "di", vi: "ở tại", tr: "", hu: "", lt: "iš", lv: "no", et: "", fi: "", ga: "i in as", mt: "fi f", ar: "في من", he: "", hi: "में के की का", ko: "", zh: "的 在", ja: "の"
});
/**
 * Words of an address, a workplace, a contact or a form of address: with a name or a number beside them they are the detail, not a claim.
 * Four groups a line: where somebody lives ; how somebody is reached ; workplaces ; what stands before a name.
 */
const ADDRESS_LINES: Readonly<Record<string, string>> = Object.freeze({
  en: "street st road rd lane avenue ave square court close row drive terrace way house flat apartment apt floor block building village town city county postcode no number ; phone tel telephone mobile email mail ; pharmacy school hospital clinic shop bakery restaurant company firm bank hotel office church ltd inc ; mr mrs ms miss dr prof",
  ro: "strada str bulevardul bd aleea calea piața nr numărul bloc bl scara sc etaj et apartament apartamentul ap casa sat satul comuna oraș orașul județ județul sector sectorul cod ; telefon tel mobil email mail cnp ; farmacia farmacie școala școală liceul grădinița spitalul spital clinica magazinul firma banca hotelul restaurantul brutăria srl sa ; domnul domnului doamna doamnei dl d-l dna d-na dr prof",
  de: "straße strasse str weg platz allee gasse haus wohnung etage stock block nr nummer dorf stadt ; telefon tel handy email mail ; apotheke schule krankenhaus klinik geschäft laden firma bank hotel restaurant bäckerei gmbh ag ; herr herrn frau dr prof",
  fr: "rue avenue av boulevard bd place chemin allée impasse quai maison appartement apt étage bâtiment bat village ville no numéro ; téléphone tél tel portable email mail ; pharmacie école lycée hôpital clinique magasin société entreprise banque hôtel restaurant boulangerie sarl sa ; monsieur m madame mme mademoiselle mlle dr pr",
  es: "calle c avenida av avda plaza paseo camino carretera casa piso puerta planta bloque edificio pueblo ciudad número núm ; teléfono tel móvil email correo ; farmacia escuela colegio instituto hospital clínica tienda empresa banco hotel restaurante panadería sl sa ; señor sr señora sra don doña dr dra prof",
  it: "via viale v piazza corso vicolo casa appartamento piano scala palazzo paese città numero n ; telefono tel cellulare email mail ; farmacia scuola liceo ospedale clinica negozio ditta azienda banca albergo ristorante panificio srl spa ; signor signore sig signora dott dottor dottoressa prof",
  pt: "rua r avenida av praça travessa estrada casa apartamento apto andar bloco prédio aldeia vila cidade número nº ; telefone tel telemóvel celular email ; farmácia escola hospital clínica loja empresa banco hotel restaurante padaria lda sa ; senhor sr senhora sra dom dona dr dra prof",
  nl: "straat laan weg plein gracht huis flat verdieping nummer nr dorp stad ; telefoon tel mobiel email mail ; apotheek school ziekenhuis kliniek winkel bedrijf bank hotel restaurant bakkerij bv nv ; meneer dhr mevrouw mevr mw dr prof",
  sv: "gata gatan väg vägen torg torget hus lägenhet lgh våning nr nummer by stad ; telefon tel mobil epost mail ; apotek apoteket skola skolan sjukhus sjukhuset klinik butik företag bank hotell restaurang bageri ab ; herr fru dr prof",
  da: "gade gaden vej vejen plads torv hus lejlighed etage nr nummer landsby by ; telefon tlf mobil email mail ; apotek apoteket skole skolen hospital hospitalet klinik butik firma bank hotel restaurant bageri aps ; hr fru dr prof",
  uk: "вулиця вулиці вулицю вул проспект просп площа провулок пров бульвар будинок буд квартира кв поверх село селі місто місті області область район номер ; телефон тел пошта ; аптека аптеки аптеці школа школи школі лікарня лікарні магазин магазину фірма банк готель ресторан ; пан пана пані др проф",
  ru: "улица улице улицы ул проспект просп площадь переулок пер бульвар дом д квартира кв этаж село город городе г область район номер ; телефон тел почта ; аптека аптеки аптеке школа школы школе больница больницы магазин фирма банк отель ресторан ; господин госпожа др проф",
  pl: "ulica ulicy ul aleja al plac pl dom mieszkanie m piętro blok wieś miasto numer nr ; telefon tel komórka email mail ; apteka apteki aptece szkoła szkoły szkole szpital szpitala klinika sklep firma bank hotel restauracja piekarnia ; pan pana pani dr prof",
  bg: "улица ул булевард бул площад пл къща апартамент ап етаж ет блок бл село град номер ; телефон тел ; аптека училище болница магазин фирма банка хотел ; господин г-н госпожа г-жа др проф",
  cs: "ulice ulici ul náměstí nám třída dům byt patro blok vesnice město číslo č ; telefon tel mobil email ; lékárna lékárně škola škole nemocnice obchod firma banka hotel ; pan pana paní dr prof",
  sk: "ulica ulici ul námestie nám trieda dom byt poschodie blok dedina mesto číslo č ; telefón tel mobil email ; lekáreň lekárni škola škole nemocnica obchod firma banka hotel ; pán pána pani dr prof",
  hr: "ulica ulici ul trg cesta kuća stan kat blok selo grad broj br ; telefon tel mobitel email ; ljekarna ljekarni škola školi bolnica trgovina tvrtka banka hotel ; gospodin g gospođa gđa dr prof",
  sl: "ulica ulici ul trg cesta hiša stanovanje nadstropje blok vas mesto številka št ; telefon tel email ; lekarna lekarni šola šoli bolnišnica trgovina podjetje banka hotel ; gospod g gospa ga dr prof",
  el: "οδός οδό λεωφόρος πλατεία σπίτι διαμέρισμα όροφος χωριό πόλη αριθμός αρ ; τηλέφωνο τηλ κινητό ; φαρμακείο σχολείο νοσοκομείο κατάστημα εταιρεία τράπεζα ; κύριος κύριο κυρία κ δρ",
  hu: "utca u út tér körút ház lakás emelet épület falu város szám sz ; telefon tel mobil email ; gyógyszertár iskola kórház üzlet bolt cég bank szálloda ; úr asszony dr prof",
  lt: "gatvė gatvėje g prospektas aikštė namas butas aukštas kaimas miestas numeris nr ; telefonas tel ; vaistinė mokykla ligoninė parduotuvė įmonė bankas ; ponas ponia dr prof",
  lv: "iela ielā prospekts laukums māja dzīvoklis dz stāvs ciems pilsēta numurs nr ; tālrunis tel ; aptieka skola slimnīca veikals uzņēmums banka ; kungs kundze dr prof",
  et: "tänav tn tee väljak maja korter krt korrus küla linn number nr ; telefon tel ; apteek kool haigla pood ettevõte pank ; härra hr proua pr dr prof",
  fi: "katu tie tori talo asunto as kerros kylä kaupunki numero nro ; puhelin puh ; apteekki koulu sairaala kauppa yritys pankki ; herra rouva tri prof",
  ga: "sráid bóthar ascaill teach árasán urlár sráidbhaile baile cathair uimhir ; fón ; cógaslann scoil ospidéal siopa comhlacht banc ; an tuasal bean dr",
  mt: "triq sqaq pjazza dar appartament sular raħal belt numru ; telefon ; spiżerija skola sptar ħanut kumpanija bank ; sur sinjura dr",
  tr: "sokak sok sk cadde caddesi cad mahalle mahallesi mah bulvar ev daire kat blok köy şehir numara no ; telefon tel ; eczane eczanesi okul okulu hastane hastanesi dükkan şirket banka otel ; bay bayan bey hanım dr prof",
  id: "jalan jl gang rumah apartemen lantai blok desa kota nomor no ; telepon telp hp email ; apotek sekolah rumah sakit toko perusahaan bank hotel ; bapak pak ibu bu dr prof",
  vi: "đường phố ngõ số nhà căn hộ tầng tòa làng thành phố quận huyện xã ; điện thoại email ; hiệu thuốc trường bệnh viện cửa hàng công ty ngân hàng khách sạn ; ông bà anh chị cô",
  ar: "شارع طريق ساحة بيت منزل شقة طابق مبنى قرية مدينة رقم ; هاتف ; صيدلية مدرسة مستشفى متجر شركة بنك فندق ; السيد السيدة الدكتور الدكتورة",
  he: "רחוב רח שדרות כיכר בית דירה קומה בניין כפר עיר מספר ; טלפון טל ; בית מרקחת בית ספר בית חולים חנות חברה בנק מלון ; מר גברת גב דר",
  hi: "सड़क मार्ग गली मकान फ्लैट मंज़िल गाँव शहर नंबर ; फ़ोन ; दवाखाना स्कूल अस्पताल दुकान कंपनी बैंक होटल ; श्री श्रीमती डॉ",
  zh: "路 街 巷 号 號 楼 樓 室 层 村 镇 市 区 县 省 小区 ; 电话 ; 药店 学校 小学 中学 医院 商店 公司 银行 酒店 ; 先生 女士 小姐 太太",
  ja: "通り 丁目 番地 号 階 室 村 町 市 区 県 ; 電話 ; 薬局 学校 小学校 中学校 病院 店 会社 銀行 ホテル ; さん 様 氏 君",
  ko: "길 로 동 호 층 아파트 마을 도시 시 구 번지 번호 ; 전화 ; 약국 학교 병원 가게 회사 은행 호텔 ; 씨 님"
});

const groupOf = (group: number): Readonly<Record<string, string>> => Object.freeze(Object.fromEntries(Object.entries(ADDRESS_LINES).map(([language, line]) => [language, line.split(" ; ")[group]!])));
export const ADDRESS_WORDS: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries(Object.entries(ADDRESS_LINES).map(([language, line]) => [language, line.replaceAll(" ; ", " ")])));
/** Only beside one of these is a short figure a house number, a flat or a postcode. */
export const STREET_WORDS = groupOf(0);
/** A figure after one of these is somebody's number. */
export const CONTACT_WORDS = groupOf(1);
/** "Mrs", "domnul": it goes with the name or it stands alone in front of a stand-in. */
export const TITLE_WORDS = groupOf(3);

/** Words for a relative, and "my", "her": a name right after them ("my sister Ana Pop") may simply go. */
export const KIN_WORDS: Readonly<Record<string, string>> = Object.freeze({
  en: "sister brother mother father mum mom dad son daughter wife husband partner aunt uncle cousin grandmother grandfather boss dentist", ro: "sora fratele mama tatăl tata fiul fiica fiicei fiului soția soțul soției soțului mătușa unchiul vara vărul bunica bunicul surorii fratelui mamei șeful șefa",
  de: "schwester bruder mutter vater sohn tochter frau mann tante onkel cousin cousine oma opa chef chefin", fr: "sœur frère mère père fils fille femme mari tante oncle cousin cousine", es: "hermana hermano madre padre hijo hija esposa esposo marido mujer tía tío prima primo jefe jefa",
  it: "sorella fratello madre padre figlio figlia moglie marito zia zio cugina cugino", pt: "irmã irmão mãe pai filho filha esposa marido tia tio prima primo", nl: "zus broer moeder vader zoon dochter vrouw man tante oom", sv: "syster bror mamma pappa mor far son dotter fru man", da: "søster bror mor far søn datter kone mand",
  uk: "сестра сестри сестру брат брата мати матері тато батько батька син сина дочка дочки дружина дружини чоловік чоловіка сестрі брату братові батькові батьку сину дочці дружині чоловікові чоловіку", ru: "сестра сестры сестру брат брата мать матери отец отца сын сына дочь дочери жена жены муж мужа сестре брату отцу сыну жене жену мужу", pl: "siostra siostry siostrę brat brata matka matki ojciec ojca syn syna córka córki żona żony mąż męża siostrze bratu matce ojcu synowi córce żonie żonę mężowi",
  bg: "сестра брат майка баща син дъщеря съпруга съпруг", cs: "sestra sestry sestru bratr bratra matka matky otec otce syn syna dcera dcery manželka manžel", sk: "sestra sestry sestru brat brata matka matky otec otca syn syna dcéra dcéry manželka manžel", hr: "sestra sestre sestru brat brata majka majke otac oca sin sina kći žena muž",
  sl: "sestra sestre sestro brat brata mati matere oče očeta sin sina hči žena mož", el: "αδερφή αδερφός μητέρα πατέρας γιος κόρη σύζυγος", hu: "nővérem húgom bátyám öcsém anyám apám fiam lányom feleségem férjem", id: "saudara kakak adik ibu ayah anak istri suami", tr: "kardeşim ablam annem babam oğlum kızım eşim",
  zh: "姐姐 妹妹 哥哥 弟弟 母亲 父亲 儿子 女儿 妻子 丈夫", ja: "姉 妹 兄 弟 母 父 息子 娘 妻 夫"
});
export const POSSESSIVES: Readonly<Record<string, string>> = Object.freeze({
  en: "my your his her our their", ro: "mea meu mei mele ta tău sa său lui ei noastră nostru voastră vostru lor", de: "mein meine meinen meiner meinem dein deine deinen deiner deinem sein seine seinen seiner seinem ihr ihre ihren ihrer ihrem unser unsere unseren unserer unserem euer eure", fr: "mon ma ton ta son sa notre votre leur",
  es: "mi tu su nuestra nuestro vuestra vuestro", it: "mia mio tua tuo sua suo nostra nostro vostra vostro", pt: "meu minha teu tua seu sua nosso nossa", nl: "mijn jouw uw zijn haar ons onze hun", sv: "min din sin hans hennes vår er deras", da: "min din sin hans hendes vores jeres deres",
  uk: "мій моя мого мою моєї його її наш наша", ru: "мой моя моего мою моей его её наш наша", id: "saya", vi: "tôi", ar: "", he: "שלי שלו שלה"
});
/**
 * After what is set apart by commas these words go on with a list or turn to somebody else: "the landlord, Ana Pop, and Eva" may be three
 * people. A language that is not here writes them another way, and there nothing goes between commas without a stand-in.
 */
export const AND_OR_WORDS: Readonly<Record<string, string>> = Object.freeze({
  en: "and or nor but plus as with", ro: "și sau ori nici dar iar ci plus precum cu", de: "und oder noch aber sondern sowie mit", fr: "et ou ni mais ainsi avec", es: "y e o u ni pero sino con", it: "e ed o od né ma con", pt: "e ou nem mas com", nl: "en of noch maar met", sv: "och eller men samt med",
  da: "og eller men samt med", uk: "і й та або чи ні але а з", ru: "и или ни но а с", pl: "i oraz lub albo ani ale a z", bg: "и или ни но а с", cs: "a i nebo ani ale s", sk: "a i alebo ani ale s", hr: "i ili ni ali a s", sl: "in ali ne pa s", el: "και κι ή ούτε αλλά με", hu: "és vagy sem de meg",
  lt: "ir arba ar nei bet su", lv: "un vai ne bet ar", et: "ja või ega aga ning", fi: "ja tai eikä mutta sekä", ga: "agus nó ná ach", mt: "u jew lanqas imma", tr: "ve veya ya ne ama ile", id: "dan atau tetapi tapi serta dengan", vi: "và hoặc hay nhưng cùng với", hi: "और या न लेकिन पर"
});
/** An English question's first word: "Should my sister Ana Pop sue?" can only mean that they are one person. */
export const QUESTION_OPENERS: Readonly<Record<string, string>> = Object.freeze({ en: "should shall can could will would may might must did does do is are was were has have had" });
/** A public office held by one person, by its beginning: right before a name it says that the name is a public one. The bodies ("court", "police") are not here. */
export const OFFICE_HOLDERS: Readonly<Record<string, string>> = Object.freeze({
  en: "mayor minister president senator judge prosecutor governor ambassador ombudsman councillor chancellor", ro: "primarul primarului primăriț viceprimar ministrul ministrului ministra ministre președint judecător procuror prefect senator ambasador consilier", de: "bürgermeister oberbürgermeister minister präsident richter staatsanwält senator kanzler botschafter",
  es: "alcald ministr president juez jueza fiscal senador gobernador embajador", fr: "maire ministr président juge procureur préfet sénateur ambassadeur", it: "sindac ministr president giudic procurator prefett senator ambasciat", pt: "prefeit ministr president juiz juíza procurador senador governador embaixador",
  nl: "burgemeester minister president rechter senator ambassadeur", sv: "borgmästar minister statsminister president domare åklagare ambassadör", da: "borgmester minister statsminister præsident dommer anklager ambassadør", uk: "мер= мера= міністр президент суддя судді прокурор губернатор посол", ru: "мэр= мэра= министр президент судья судьи прокурор губернатор посол",
  pl: "burmistrz prezydent minister ministra sędzia sędzie prokurator wojewoda senator ambasador"
});
