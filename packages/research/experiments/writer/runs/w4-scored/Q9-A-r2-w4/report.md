**In the sources found, AlphaFold 3 predicts protein-ligand poses more accurately than classical docking, reaching 64.9% best-of-25 success across 558 targets in one preprint, but that edge narrows for unseen proteins and ion channels and depends on training-set overlap [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219), [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf).**

With the binding pocket given, AutoDock Vina reaches about 60% and AlphaFold 3 over 93% in a 2024 preprint that quotes earlier results, while a FoldBench preprint reports AlphaFold 3 at 64.9% overall and 64.3% on ligands unlike the training set [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219), [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600). Success falls for proteins and ligands with little training-set similarity, and on voltage-gated channel complexes top-ranked poses were far from native (median heavy-atom RMSD about 20 Å), so the main limit is novelty and sampling rather than average accuracy [P81](https://www.nature.com/articles/s41467-025-67127-3_reference.pdf), [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P90](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf).

## Key studies

| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |
| --- | --- | --- | --- | --- |
| FoldBench | Preprint benchmark of 558 protein-ligand targets [P43](https://www.biorxiv.org/content/10.1101/2025.05.22.655600) | AlphaFold 3 vs other co-folding models; ligand RMSD under 2 Å, best of 25 predictions [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P47](https://www.biorxiv.org/content/10.1101/2025.05.22.655600) | AlphaFold 3 64.9% overall; 69.0% unseen protein; 64.3% unseen ligand [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600) | not reported in the sources |
| Nav, Cav and Kv channel benchmark | Benchmark of 22 Nav and Cav complexes completed by all three methods [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) | AlphaFold 3, Boltz-2 and Protenix-v2 vs experimental ligand-bound structures [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) | Median top-ranked ligand heavy-atom RMSD 19.85 Å AlphaFold 3; 22.12 Å Boltz-2; 20.25 Å Protenix-v2 [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) | Best-of-25 pose within 5 Å in two, three and three systems respectively [P90](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf) |
| Cross-docking and redocking benchmark | Benchmark of GSK-3β (69) and AChE (22) complexes [P13](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P15](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3 and Boltz-2 vs GNINA 1.3 rigid cross-docking [P13](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | GSK-3β best-pose failure (over 2 Å): AlphaFold 3 7.2%; GNINA 1.3 cross-docking 95.23% [P13](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AChE best-pose failure ∼50% for AlphaFold 3 and Boltz-2 [P16](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) |

## The evidence

### Against classical docking

A 2024 preprint reports AlphaFold 3 at about 81% native-pose success within 2 Å in blind docking on PoseBusters V2, against 38% for DiffDock, figures it attributes to earlier work [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219). A 2026 review reports AlphaFold 3 at 76.4% in protein-ligand docking, a 1.8-fold gain over prior approaches and 50% greater accuracy than physics-based methods [P42](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). A 2025 preprint describes AlphaFold 3 as succeeding on roughly three-quarters of PoseBusters cases, and gives Chai-1 at 77% against 76% for AlphaFold 3 [P55](https://arxiv.org/abs/2506.00147), [P56](https://arxiv.org/abs/2506.00147). A 2025 peer-reviewed benchmark finds deep-learning cofolding methods generally outperform conventional P2Rank and AutoDock Vina, but remain challenged by new targets [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923).

### Older models and generalisation

A 2025 review states that AlphaFold 2 models predict ligand poses about as well as traditional docking, and worse than docking to experimental structures [P41](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). Across the same peer-reviewed benchmark, ligand success correlates with a complex's similarity to PDB training data, most strongly for Boltz-1, AlphaFold 3 and Chai-1 [P8](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). A 2025 peer-reviewed study found AlphaFold 3 more confident in its top-ranked pose than Boltz-2, which often sampled native-like poses but ranked them poorly [P9](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P10](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). A benchmark published on nature.com on 4 December 2025 finds ligand accuracy diminishes as ligand similarity to training data decreases, and AlphaFold 3 performs best across most tasks [P81](https://www.nature.com/articles/s41467-025-67127-3_reference.pdf), [P85](https://www.nature.com/articles/s41467-025-67127-3_reference.pdf).

## What the evidence does not establish

### Novel ligands and proteins

Accuracy for ligands unlike the training set is only slightly below the overall figure in one preprint, and the sources found do not quantify the drop in the peer-reviewed benchmark [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P81](https://www.nature.com/articles/s41467-025-67127-3_reference.pdf). A preprint argues models rely on memorised ligand binding modes, so the 64.9% figure may overstate generalisation [P46](https://www.biorxiv.org/content/10.1101/2025.05.22.655600), [P47](https://www.biorxiv.org/content/10.1101/2025.05.22.655600).

### Ion channels and sampling

On Nav, Cav and Kv channel complexes, median top-ranked poses were far from native and best-of-25 sampling reached 5 Å in only a few systems; the authors call current cofolding unreliable as a stand-alone predictor [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P90](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf), [P91](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf). Only 22 Nav and Cav complexes were completed by all three methods, and Kv coverage was too sparse for the balanced comparison, so these numbers are a small sample [P89](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf).

### Protein conformation versus ligand placement

A 2026 peer-reviewed benchmark of kinases and GPCRs finds ligand RMSD can be low while activation-loop, DFG and ICL3 conformations are mispredicted [P75](https://pubmed.ncbi.nlm.nih.gov/43001918), [P76](https://pubmed.ncbi.nlm.nih.gov/43001918). Under redocking into the crystal receptor, DiffDock reached a 75% success rate, so physics-style docking depends heavily on receptor conformation [P12](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

### Conflicting pose-accuracy estimates

The sources differ on the size of the gap: a preprint gives AlphaFold 3 over 93% against AutoDock Vina at about 60% with the pocket given, while a review gives only a 50% relative gain without stating conditions, so the margin over docking is uncertain [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219), [P42](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). Blind-docking and pocket-given results are not directly comparable, and the studies use different success thresholds and target sets [P50](https://www.biorxiv.org/content/10.1101/2024.06.03.597219), [P44](https://www.biorxiv.org/content/10.1101/2025.05.22.655600).

*Searched on 12 December 2026: 11 searches of PubMed, preprint servers, ClinicalTrials.gov and the web. The newest source cited is from October 2026, also the newest found.*

## Sources

1. [FoldBench: An All-atom Benchmark for Biomolecular Structure Prediction](https://www.biorxiv.org/content/10.1101/2025.05.22.655600). bioRxiv preprint, not peer reviewed, 2025. Cited as P43, P44, P46, P47.
2. [Do Deep Learning Models for Co-Folding Learn the Physics of Protein-Ligand Interactions?](https://www.biorxiv.org/content/10.1101/2024.06.03.597219). bioRxiv preprint, not peer reviewed, 2024. Cited as P50.
3. [\[Benchmarking protein-ligand\](https://www.frontiersin.org/articles/10.3389/frbis.2026.1937302/full) # \[co-folding across Nav, Cav and\](https://www.frontiersin.org/articles/10.3389/frbis.2026.1937302/full) # \[Kv-family channels\](https://www.frontiersin.org/articles/10.3389/frbis.2026.1937302/full)](https://www.frontiersin.org/journals/biophysics/articles/10.3389/frbis.2026.1937302/pdf). frontiersin.org. Cited as P89, P90, P91.
4. [Benchmarking all-atom biomolecular structure prediction with FoldBench](https://www.nature.com/articles/s41467-025-67127-3_reference.pdf). nature.com. Cited as P81, P85.
5. [Cross-docking and redocking reveal distinct determinants of success in physics-based and AI-driven binding pose prediction in protein–ligand complexes](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). PubMed, 2026. Cited as P9, P10, P12, P13, P15, P16.
6. [The transformative impact of AI-enabled AlphaFold 3: evolution, current status, and future prospects in structural biology](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). PubMed, 2026. Cited as P41, P42.
7. [State-aware protein-ligand complex prediction using AlphaFold3 with purified sequences](https://arxiv.org/abs/2506.00147). arXiv preprint, not peer reviewed, 2025. Cited as P55, P56.
8. [Assessing the potential of deep learning for protein–ligand docking](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). PubMed, 2025. Cited as P3, P8.
9. [Benchmarking Protein–Ligand Cofolding Models: Correct Ligand Placement Is Decoupled From Accurate Protein Conformation](https://pubmed.ncbi.nlm.nih.gov/43001918). PubMed, 2026. Cited as P75, P76.
