// Who a site's structured data can name as its owner: a Person, an Organization, or any of the Organization's kinds in
// schema.org (LocalBusiness and its Bakery, Restaurant, Dentist, ...). A name pattern missed the kinds whose names do not
// end in Business or Store: suede, 22nd batch, is a Bakery whose sameAs already listed its channels.
// From https://schema.org/version/latest/schemaorg-current-https-types.csv (Organization and every type below it), 2026-12.
const ORGANIZATION_TYPES = new Set([
  'AccountingService', 'AdultEntertainment', 'Airline', 'AmusementPark', 'AnimalShelter', 'ArchiveOrganization',
  'ArtGallery', 'Attorney', 'Audiology', 'AutoBodyShop', 'AutoDealer', 'AutoPartsStore', 'AutoRental', 'AutoRepair',
  'AutoWash', 'AutomatedTeller', 'AutomotiveBusiness', 'Bakery', 'BankOrCreditUnion', 'BarOrPub', 'BeautySalon',
  'BedAndBreakfast', 'BikeStore', 'BookStore', 'BowlingAlley', 'Brewery', 'CafeOrCoffeeShop', 'Campground', 'Casino',
  'ChildCare', 'ClothingStore', 'CollegeOrUniversity', 'ComedyClub', 'CommunityHealth', 'ComputerStore',
  'Consortium', 'ConvenienceStore', 'Cooperative', 'Corporation', 'CovidTestingFacility', 'DanceGroup', 'DaySpa',
  'Dentist', 'DepartmentStore', 'Dermatology', 'DiagnosticLab', 'DietNutrition', 'Distillery',
  'DryCleaningOrLaundry', 'EducationalOrganization', 'Electrician', 'ElectronicsStore', 'ElementarySchool',
  'Emergency', 'EmergencyService', 'EmploymentAgency', 'EntertainmentBusiness', 'ExerciseGym', 'FastFoodRestaurant',
  'FinancialService', 'FireStation', 'Florist', 'FoodEstablishment', 'FundingAgency', 'FundingScheme',
  'FurnitureStore', 'GardenStore', 'GasStation', 'GeneralContractor', 'Geriatric', 'GolfCourse', 'GovernmentOffice',
  'GovernmentOrganization', 'GroceryStore', 'Gynecologic', 'HVACBusiness', 'HairSalon', 'HardwareStore',
  'HealthAndBeautyBusiness', 'HealthClub', 'HighSchool', 'HobbyShop', 'HomeAndConstructionBusiness',
  'HomeGoodsStore', 'Hospital', 'Hostel', 'Hotel', 'HousePainter', 'IceCreamShop', 'IndividualPhysician',
  'InsuranceAgency', 'InternetCafe', 'JewelryStore', 'LegalService', 'Library', 'LibrarySystem', 'LiquorStore',
  'LocalBusiness', 'Locksmith', 'LodgingBusiness', 'MedicalBusiness', 'MedicalClinic', 'MedicalOrganization',
  'MensClothingStore', 'MiddleSchool', 'Midwifery', 'MobilePhoneStore', 'Motel', 'MotorcycleDealer',
  'MotorcycleRepair', 'MovieRentalStore', 'MovieTheater', 'MovingCompany', 'MusicGroup', 'MusicStore', 'NGO',
  'NailSalon', 'NewsMediaOrganization', 'NightClub', 'Notary', 'Nursing', 'Obstetric', 'OfficeEquipmentStore',
  'Oncologic', 'OnlineBusiness', 'OnlineMarketplace', 'OnlineStore', 'Ophthalmology', 'Optician', 'Optometric',
  'Organization', 'Otolaryngologic', 'OutletStore', 'PawnShop', 'Pediatric', 'PerformingGroup', 'PetStore',
  'Pharmacy', 'Physician', 'PhysiciansOffice', 'Physiotherapy', 'PlasticSurgery', 'Plumber', 'Podiatric',
  'PoliceStation', 'PoliticalParty', 'PostOffice', 'Preschool', 'PrimaryCare', 'ProfessionalService', 'Project',
  'Psychiatric', 'PublicHealth', 'PublicSwimmingPool', 'RadioStation', 'RealEstateAgent', 'RecyclingCenter',
  'ResearchOrganization', 'ResearchProject', 'Resort', 'Restaurant', 'RoofingContractor', 'School',
  'SearchRescueOrganization', 'SelfStorage', 'ShoeStore', 'ShoppingCenter', 'SkiResort', 'SportingGoodsStore',
  'SportsActivityLocation', 'SportsClub', 'SportsOrganization', 'SportsTeam', 'StadiumOrArena', 'Store',
  'TattooParlor', 'TelevisionStation', 'TennisComplex', 'TheaterGroup', 'TireShop', 'TouristInformationCenter',
  'ToyStore', 'TravelAgency', 'VacationRental', 'VeterinaryCare', 'WholesaleStore', 'Winery', 'WorkersUnion'
]);

const bare = type => String(type ?? '').split(/[/#:]/).at(-1);

// A type of the site's own vocabulary named like one (MyStore, LocalBusiness-like names) is read the same way.
export const ownerType = type => bare(type) === 'Person' || ORGANIZATION_TYPES.has(bare(type)) ||
  /(?:Business|Store|Organization)$/.test(bare(type));
