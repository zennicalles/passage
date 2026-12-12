**In head-to-head cross-docking cases AlphaFold 3 gave 92.1% of poses within 2 Å against 13.6% for GNINA 1.3 rigid docking, but the sources found show that advantage narrowing or reversing for novel complexes [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P30](https://doi.org/10.64898/2025.12.09.693161).**

On cross-docking cases from training-set complexes, AlphaFold 3 reached 92.1% success (HA-RMSD ≤ 2 Å, N=127) with mean HA-RMSD 0.76 ± 1.25 Å, against 13.6% (N=125) and 3.97 ± 2.56 Å for GNINA 1.3 rigid docking [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). That gain applies to ligands resembling the training data; a 2025 preprint found physics-based docking outperformed co-folding for novel complexes with low similarity to the PDB [P30](https://doi.org/10.64898/2025.12.09.693161). The main limits are that the head-to-head numbers come from three targets and that AlphaFold 3 is scored without pocket input while the classical method is not on equal terms [P19](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

## Key studies

| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |
| --- | --- | --- | --- | --- |
| Cross-docking and redocking benchmark (Furui-type comparison of AF3, Boltz-2, DiffDock, GNINA 1.3) | Benchmark on GSK-3β, BACE1 and AChE complexes in training data; AF3 N=127, GNINA 1.3 N=125 [P19](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3 vs GNINA 1.3 rigid docking, crossdock condition [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AF3 92.1% success, mean HA-RMSD 0.76 ± 1.25 Å; GNINA 1.3 13.6% success, 3.97 ± 2.56 Å [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | Boltz-2 89.5% (N=95); DiffDock 93.5% (N=92); GNINA 1.3 redock 87.3% success [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) |
| LiPP lipid–protein benchmark | Benchmark of 311 nonredundant lipid–protein complex structures [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3 vs Chai-1, RoseTTAFold AA, DiffDock-L and AutoDock Vina [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AF3 76.1% success at RMSD < 2 Å, highest of the tools tested [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AF3 success falls to 47.2% for structures not seen during training [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) |
| Coronavirus Mpro pose and potency comparison | ASAP Antiviral Challenge 2025 data for SARS-CoV-2 and MERS-CoV main protease ligands [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3 vs Glide, AutoDock Vina, FlexS, Boltz-2, DiffDock, GNINA [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3 success rate 88.1%, average ligand RMSD 1.12 Å; highest pose accuracy reported [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | Potency MAE 0.606 (MERS-CoV Mpro) and 0.724 (SARS-CoV-2 Mpro) pIC50 using AF3 poses [P81](https://pubmed.ncbi.nlm.nih.gov/41429653/) |

## The evidence

### Benchmark results

The original AlphaFold 3 paper reports a large protein-ligand improvement without docking and judges it on PoseBusters-style pocket-aligned RMSD < 2 Å [P69](https://pubmed.ncbi.nlm.nih.gov/PMC11168924), [P67](https://pubmed.ncbi.nlm.nih.gov/PMC11168924). A 2025 benchmark of DL and conventional methods found cofolding methods generally outperform conventional docking, with AF3 best overall when deep MSAs are available [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923), [P7](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). A 2026 review reports AF3 at 76.4% accuracy in protein-ligand docking, 1.8-fold over prior approaches and 50% above physics-based methods; this figure is as reported in that review [P76](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). A 2024 open-source baseline using pocket information outperformed blind AF3 on PoseBusters and came much closer to pocket-specified AF3, per a 2024 web blog [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking).

### Novel and cross-docked targets

A 2025 preprint on Runs N' Poses argues co-folding success tracks similarity to the training set, while docking success tracks ligand flexibility and pocket burial [P30](https://doi.org/10.64898/2025.12.09.693161). A 2025 review notes AlphaFold models give comparable docking poses to traditional methods, below docking into experimental structures [P75](https://pubmed.ncbi.nlm.nih.gov/PMC13099841).

## Safety

AF3 violates ligand chirality in about 4.4% of benchmark cases and can generate plausible but wrong poses for novel ligands, per a 2026 blog [P44](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). In a 2026 preprint, some predicted ligands clashed with the protein, in about 80% of models for Hsp90 despite high ligand pLDDT [P25](https://doi.org/10.64898/2026.01.04.697564).

## What the evidence does not establish

### Affinity and novel ligands

AF3 gives poses and confidence, not binding affinity, and a 2026 review reports minimal correlation between its predicted and experimental affinities [P77](https://pubmed.ncbi.nlm.nih.gov/PMC13099841), [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). Confidence (pLDDT) correlates only weakly with ligand RMSD in one preprint (R² = 0.35), so confidence cannot be used alone to pick poses [P24](https://doi.org/10.64898/2026.01.04.697564).

### Conflicting head-to-head results

A 2026 cross-docking study favours AF3 over GNINA, while a 2025 preprint finds physics-based docking better for novel complexes; the populations differ (training-overlap cases versus low-similarity complexes) [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P30](https://doi.org/10.64898/2025.12.09.693161). Blogs disagree on the right comparator: AF3 beats Vina, yet a pocket-informed Vina-style baseline beats blind AF3 on PoseBusters [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t), [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking).

### Lipids and ions

The LiPP benchmark found AF3 falls to 47.2% for unseen lipid complexes, and the evidence does not extend these figures to small-molecule drug-like ligands [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/).

*Searched on 12 December 2026: 12 searches of PubMed, preprint servers, the web and ClinicalTrials.gov. The newest source found is from October 2026; the newest cited, September 2026.*

## Sources

1. [Cross-docking and redocking reveal distinct determinants of success in physics-based and AI-driven binding pose prediction in protein–ligand complexes](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). PubMed, 2026.
2. [Comparative Assessment of the Utility of Co-Folding and Docking for Small-Molecule Drug Design](https://doi.org/10.64898/2025.12.09.693161). bioRxiv preprint, not peer reviewed, 2025.
3. [The LiPP Benchmark Set for Modeling Lipid–Protein Complexes: Comparison of Co-Folding and Docking Methods](https://pubmed.ncbi.nlm.nih.gov/42268396/). PubMed, 2026.
4. [A Comparative Study of Deep Learning and Classical Modeling Approaches for Protein–Ligand Binding Pose and Affinity Prediction in Coronavirus Main Proteases](https://pubmed.ncbi.nlm.nih.gov/41429653/). PubMed, 2025.
5. [Accurate structure prediction of biomolecular interactions with AlphaFold 3](https://pubmed.ncbi.nlm.nih.gov/PMC11168924). PubMed, 2024.
6. [Assessing the potential of deep learning for protein–ligand docking](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). PubMed, 2025.
7. [The transformative impact of AI-enabled AlphaFold 3: evolution, current status, and future prospects in structural biology](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). PubMed, 2026.
8. [Approaching AlphaFold 3 docking accuracy in 100 lines of code](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). inductive.bio.
9. [What AlphaFold3 Changes for Binding and Complex Prediction — and What It Doesn't — Orbion Blog](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). orbion.life.
10. [The Influence of Ligands on AlphaFold3 Prediction of Cryptic Pockets](https://doi.org/10.64898/2026.01.04.697564). bioRxiv preprint, not peer reviewed, 2026.
