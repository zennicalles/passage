**AlphaFold 3 beats classical docking in the reported comparisons, with about 81% of PoseBusters V2 blind poses within 2 Å, but its success falls to 64.9% on a wider benchmark and to median ligand errors near 20 Å on ion-channel complexes [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219), [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf).**

Across benchmarks, AlphaFold 3 places the ligand within 2 Å in about 65 to 81 percent of cases, against about 60% for AutoDock Vina when the binding site is supplied, as reported in a 2024 preprint [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219). Accuracy is lower for unseen ligands and for ion-channel complexes, and most of the sources are preprints or benchmarks, so the main limit is training-set overlap and ligand novelty [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P46](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P15](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

## Key studies

| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |
| --- | --- | --- | --- | --- |
| FoldBench | Benchmark preprint; 558 protein-ligand targets, 76 unseen-protein and 482 unseen-ligand [P43](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600) | AlphaFold 3 vs four other co-folding models; ligand success rate [P43](https://www.biorxiv.org/content/10.1101/2025.05.22.655600) | AlphaFold 3 64.9% overall; 69.0% unseen protein; 64.3% unseen ligand [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600) | Surpasses runner-up Boltz-1 by nearly 10 points overall [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600) |
| Nav/Cav/Kv co-folding benchmark (Zhu and Rahman, 2026) | Benchmark; 22 Nav and Cav complexes completed by all three methods; 301 jobs [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) | AlphaFold 3 vs Boltz-2 vs Protenix-v2, blind top-ranked pose [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) | Median top-ranked ligand heavy-atom RMSD: AlphaFold 3 19.85 Å; Boltz-2 22.12 Å; Protenix-v2 20.25 Å [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) | Best-of-25 pose within 5 Å in only two, three and three systems; same-pocket recovery below 50% [P90](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) |
| Cross-docking and redocking benchmark (2026) | Benchmark; 69 GSK-3β complexes, plus AChE and BACE1 sets [P13](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P15](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3 vs GNINA 1.3 rigid cross-docking; best-pose RMSD above 2 Å [P13](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | GSK-3β best-pose HA-RMSD failure: AlphaFold 3 7.2%; GNINA 1.3 rigid cross-docking 95.23% [P13](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AChE best-pose failure about 50% for AlphaFold 3 and Boltz-2 [P16](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) |

## The evidence

### Benchmark success rates

A 2025 FoldBench preprint, not peer reviewed, reports 64.9% for AlphaFold 3 across its full set, and a 2024 preprint cites about 81% blind-docking success on PoseBusters V2 against 38% for DiffDock [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219). A 2025 arXiv preprint describes AlphaFold 3 as succeeding for roughly three-quarters of PoseBusters cases, and a 2026 review reports 76.4% protein-ligand docking accuracy, a 1.8-fold improvement, and 50% greater accuracy than physics-based methods [P55](https://arxiv.org/abs/2506.00147), [P42](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). Chai-1 reaches 77% success on PoseBusters against 76% for AlphaFold 3, so open co-folding models perform close to it [P56](https://arxiv.org/abs/2506.00147).

### Comparison with classical docking

With the binding site given, AutoDock Vina reaches about 60% and AlphaFold 3 over 93%, as a 2024 preprint reports from other work [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219). A 2026 review says AlphaFold 2, not AlphaFold 3, has ligand-pose accuracy comparable to traditional docking [P41](https://pubmed.ncbi.nlm.nih.gov/PMC13099841).

### Dependence on training data

In FoldBench, accuracy for ligands falls as their similarity to the training set decreases, which the authors read as reliance on memorised binding modes [P81](https://www.nature.com/articles/s41467-025-67127-3_reference.pdf), [P46](https://www.biorxiv.org/content/10.1101/2025.05.22.655600). A 2025 study on the same targets finds AlphaFold 3 reached 50% or more failures for AChE despite near-complete training coverage [P16](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P15](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

## What the evidence does not establish

### Unseen ligands and ion channels

Success on unseen ligands is 64.3%, and on ion-channel complexes median top-ranked errors near 20 Å and same-pocket recovery below 50% leave the method unreliable as a stand-alone predictor [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P90](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf). Ion-channel results rest on 22 complexes, and method-native confidence showed limited discrimination of pose accuracy [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P90](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf).

### Why the estimates disagree

The 65 to 81 percent figures are 2 Å success rates on drug-like benchmarks, while the ion-channel figures are median RMSD, so they do not measure the same thing [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219), [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf). Target class, ligand novelty, the sampling budget and the metric differ across these studies, so the high figures may not carry over to membrane proteins [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P90](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P46](https://www.biorxiv.org/content/10.1101/2025.05.22.655600).

### Training overlap

AlphaFold 3 was trained on PDB entries up to September 30, 2021, covering most benchmark complexes, so benchmark success may partly reflect memorisation [P15](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P14](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

*Searched on 12 December 2026: 11 searches of PubMed, preprint servers, ClinicalTrials.gov and the web. The newest source cited is from September 2026; the newest found, October 2026.*

## Sources

1. [Do Deep Learning Models for Co-Folding Learn the Physics of Protein-Ligand Interactions?](https://www.biorxiv.org/content/10.1101/2024.06.03.597219). bioRxiv preprint, not peer reviewed, 2024. Cited as P50.
2. [FoldBench: An All-atom Benchmark for Biomolecular Structure Prediction](https://www.biorxiv.org/content/10.1101/2025.05.22.655600). bioRxiv preprint, not peer reviewed, 2025. Cited as P43, P44, P46.
3. [\[Benchmarking protein-ligand\](https://www.frontiersin.org/articles/10.3389/frbis.2026.1937302/full) # \[co-folding across Nav, Cav and\](https://www.frontiersin.org/articles/10.3389/frbis.2026.1937302/full) # \[Kv-family channels\](https://www.frontiersin.org/articles/10.3389/frbis.2026.1937302/full)](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf). frontiersin.org. Cited as P89, P90.
4. [Cross-docking and redocking reveal distinct determinants of success in physics-based and AI-driven binding pose prediction in protein–ligand complexes](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). PubMed, 2026. Cited as P13, P14, P15, P16.
5. [State-aware protein-ligand complex prediction using AlphaFold3 with purified sequences](https://arxiv.org/abs/2506.00147). arXiv preprint, not peer reviewed, 2025. Cited as P55, P56.
6. [The transformative impact of AI-enabled AlphaFold 3: evolution, current status, and future prospects in structural biology](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). PubMed, 2026. Cited as P41, P42.
7. [Benchmarking all-atom biomolecular structure prediction with FoldBench](https://www.nature.com/articles/s41467-025-67127-3_reference.pdf). nature.com. Cited as P81.
